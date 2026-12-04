package io.armtool;

import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.util.Base64;
import android.webkit.*;
import java.io.*;
import java.util.concurrent.*;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private final ExecutorService thread = Executors.newSingleThreadExecutor();
    private HtpKernel kernel;
    private WebView view;
    private ValueCallback<Uri[]> chooser;
    private String export;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        WindowManager.LayoutParams layout = getWindow().getAttributes();
        layout.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        getWindow().setAttributes(layout);
        kernel = new HtpKernel(this);
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        view = new WebView(this);
        view.setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setDomStorageEnabled(true);
        view.getSettings().setAllowFileAccess(false);
        view.getSettings().setAllowContentAccess(false);
        view.addJavascriptInterface(new Bridge(), "ArmNative");
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri uri = req.getUrl();
                String path = uri.getPath();
                if ("https".equals(uri.getScheme()) && "armtool.invalid".equals(uri.getHost()) && path != null && !path.contains("..")) {
                    String file = path.equals("/") ? "index.html" : path.substring(1);
                    String ext = file.substring(file.lastIndexOf('.') + 1);
                    String mime = ext.equals("js") ? "application/javascript" : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                    try { return new WebResourceResponse(mime == null ? "application/octet-stream" : mime, null, getAssets().open(file)); }
                    catch (IOException ignored) { }
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Missing",null,new ByteArrayInputStream(new byte[0]));
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = cb;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                startActivityForResult(intent, 1);
                return true;
            }
        });
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            android.widget.FrameLayout content = new android.widget.FrameLayout(this);
            content.addView(view);
            content.setOnApplyWindowInsetsListener((host, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.navigationBars() | WindowInsets.Type.ime());
                android.view.DisplayCutout cutout = insets.getDisplayCutout();
                host.setPadding(Math.max(edges.left, cutout == null ? 0 : cutout.getSafeInsetLeft()), 0,
                    Math.max(edges.right, cutout == null ? 0 : cutout.getSafeInsetRight()),
                    Math.max(edges.bottom, cutout == null ? 0 : cutout.getSafeInsetBottom()));
                return WindowInsets.CONSUMED;
            });
            setContentView(content);
            WindowInsetsController bars = getWindow().getInsetsController();
            bars.hide(WindowInsets.Type.statusBars());
            bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        } else {
            setContentView(view);
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
        view.loadUrl("https://armtool.invalid/");
    }

    public final class Bridge {
        @JavascriptInterface public void setDarkNavigation(boolean dark) {
            runOnUiThread(() -> {
                getWindow().setNavigationBarColor(dark ? 0xff22222c : 0xffffffff);
                View decor = getWindow().getDecorView();
                if (Build.VERSION.SDK_INT >= 30) {
                    int light = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : light, light);
                } else {
                    int flags = decor.getSystemUiVisibility();
                    decor.setSystemUiVisibility(dark ? flags & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                        : flags | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
                }
            });
        }
        @JavascriptInterface public String getCloseBehavior() {
            return getPreferences(MODE_PRIVATE).getString("closeBehavior", "exit");
        }
        @JavascriptInterface public void setCloseBehavior(String mode) {
            if ("exit".equals(mode) || "minimize".equals(mode))
                getPreferences(MODE_PRIVATE).edit().putString("closeBehavior", mode).apply();
        }
        @JavascriptInterface public void action(String action) {
            runOnUiThread(() -> performAction(action));
        }
        @JavascriptInterface public void tile(int id, String encoded, int stages) {
            thread.execute(() -> {
                String answer = "", error = "";
                try { answer = Base64.encodeToString(kernel.run(Base64.decode(encoded, Base64.DEFAULT), stages), Base64.NO_WRAP); }
                catch (Exception | LinkageError failure) { error = failure.toString(); }
                String js = "window.armTileResult(" + id + "," + JSONObject.quote(answer) + "," + JSONObject.quote(error) + ")";
                runOnUiThread(() -> { if (!isDestroyed()) view.evaluateJavascript(js, null); });
            });
        }
        @JavascriptInterface public void saveCsv(String csv) {
            runOnUiThread(() -> {
                export = csv;
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("text/csv")
                    .putExtra(Intent.EXTRA_TITLE,"armtool-trajectory.csv"), 2);
            });
        }
    }
    private void performAction(String action) {
        if ("minimize".equals(action)) moveTaskToBack(true);
        else if ("exit".equals(action)) finishAndRemoveTask();
    }
    private void handleBack() {
        view.evaluateJavascript("(() => { const d = document.querySelector('dialog[open]'); if (d) d.close(); return !!d; })()", result -> {
            if (!"true".equals(result)) performAction(getPreferences(MODE_PRIVATE).getString("closeBehavior", "exit"));
        });
    }
    @Override public void onBackPressed() { handleBack(); }
    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == 1 && chooser != null) {
            Uri[] files = null;
            if (result == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    ClipData clip = data.getClipData();
                    files = new Uri[clip.getItemCount()];
                    for (int i = 0; i < files.length; i++) files[i] = clip.getItemAt(i).getUri();
                } else if (data.getData() != null) files = new Uri[]{data.getData()};
            }
            chooser.onReceiveValue(files); chooser = null;
        }
        if (code == 2 && result == RESULT_OK && data != null && export != null) {
            try (OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                out.write(export.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            } catch (IOException e) { android.widget.Toast.makeText(this,e.toString(),1).show(); }
        }
        if (code == 2) export = null;
    }
    @Override protected void onDestroy() {
        thread.execute(() -> { try { kernel.close(); } catch (Exception ignored) {} });
        thread.shutdown(); view.destroy(); super.onDestroy();
    }
}
