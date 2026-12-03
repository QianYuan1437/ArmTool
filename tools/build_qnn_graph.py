"""Generate and numerically check the fixed-shape HTP forward-kinematics tile."""
from pathlib import Path
import numpy as np
import onnx
from onnx import TensorProto, helper
from onnx.reference import ReferenceEvaluator

shape = [64, 4, 4]
inputs = [helper.make_tensor_value_info(f"m{i}", TensorProto.FLOAT, shape) for i in range(5)]
output = helper.make_tensor_value_info("out", TensorProto.FLOAT, shape)
dims = lambda name, values: helper.make_tensor(name, TensorProto.INT64, [len(values)], values)
constants = [dims("rows", [64, 4, 1, 4]), dims("cols", [64, 1, 4, 4]), dims("axis", [3])]
nodes = []
left = "m0"
for i in range(1, 5):
    dest = "out" if i == 4 else f"p{i}"
    nodes.extend([
        helper.make_node("Reshape", [left, "rows"], [f"a{i}"]),
        helper.make_node("Transpose", [f"m{i}"], [f"t{i}"], perm=[0, 2, 1]),
        helper.make_node("Reshape", [f"t{i}", "cols"], [f"b{i}"]),
        helper.make_node("Mul", [f"a{i}", f"b{i}"], [f"c{i}"]),
        helper.make_node("ReduceSum", [f"c{i}", "axis"], [dest], keepdims=0),
    ])
    left = dest
graph = helper.make_graph(nodes, "serial_fk_tile", inputs, [output], constants)
model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)], ir_version=8)
onnx.checker.check_model(model)
rng = np.random.default_rng(1437)
feed = {i.name: rng.uniform(-1, 1, shape).astype(np.float32) for i in inputs}
ref = feed["m0"]
for i in range(1, 5):
    ref = ref @ feed[f"m{i}"]
np.testing.assert_allclose(ReferenceEvaluator(model).run(None, feed)[0], ref, atol=2e-5)
path = Path(__file__).resolve().parents[1] / "android/app/src/main/assets/fk.onnx"
path.parent.mkdir(exist_ok=True)
onnx.save(model, path)
