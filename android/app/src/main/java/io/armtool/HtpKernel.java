package io.armtool;

import android.content.Context;
import android.system.Os;
import java.io.InputStream;
import java.nio.*;
import java.util.*;
import ai.onnxruntime.*;

final class HtpKernel implements AutoCloseable {
    static final int TILE = 64 * 16;
    private final Context context;
    private OrtEnvironment env;
    private OrtSession session;

    HtpKernel(Context context) { this.context = context; }

    private void open() throws Exception {
        if (session != null) return;
        String dir = context.getApplicationInfo().nativeLibraryDir;
        String dspPath = dir + ";/vendor/lib/rfsa/adsp;/vendor/dsp/cdsp;/dsp";
        Os.setenv("ADSP_LIBRARY_PATH", dspPath, true);
        Os.setenv("DSP_LIBRARY_PATH", dspPath, true);
        env = OrtEnvironment.getEnvironment();
        try (OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
             InputStream model = context.getAssets().open("fk.onnx")) {
            Map<String, String> config = new HashMap<>();
            config.put("backend_path", dir + "/libQnnHtp.so");
            config.put("enable_htp_fp16_precision", "1");
            config.put("htp_performance_mode", "burst");
            opts.addQnn(config);
            opts.addConfigEntry("session.disable_cpu_ep_fallback", "1");
            opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.NO_OPT);
            byte[] graph = new byte[model.available()];
            new java.io.DataInputStream(model).readFully(graph);
            session = env.createSession(graph, opts);
        }
    }

    // Stage-major 64-sample tiles. Fold four successive links per HTP execution.
    synchronized byte[] run(byte[] data, int stages) throws Exception {
        if (stages < 2 || stages > 34 || data.length != stages * TILE * 4)
            throw new IllegalArgumentException("Invalid FK tile");
        open();
        FloatBuffer source = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        float[] acc = new float[TILE], identity = new float[TILE];
        source.get(acc);
        for (int i = 0; i < TILE; i += 16)
            for (int d = 0; d < 4; d++) identity[i + d * 5] = 1;
        long[] shape = {64, 4, 4};
        for (int start = 1; start < stages; start += 4) {
            Map<String, OnnxTensor> inputs = new HashMap<>();
            try {
                inputs.put("m0", OnnxTensor.createTensor(env, FloatBuffer.wrap(acc), shape));
                for (int j = 0; j < 4; j++) {
                    float[] value = identity;
                    if (start + j < stages) { value = new float[TILE]; source.get(value); }
                    inputs.put("m" + (j + 1), OnnxTensor.createTensor(env, FloatBuffer.wrap(value), shape));
                }
                try (OrtSession.Result result = session.run(inputs)) {
                    ((OnnxTensor)result.get(0)).getFloatBuffer().get(acc);
                }
            } finally { for (OnnxTensor input : inputs.values()) input.close(); }
        }
        ByteBuffer result = ByteBuffer.allocate(TILE * 4).order(ByteOrder.LITTLE_ENDIAN);
        result.asFloatBuffer().put(acc);
        return result.array();
    }

    @Override public synchronized void close() throws OrtException {
        if (session != null) { session.close(); session = null; }
    }
}
