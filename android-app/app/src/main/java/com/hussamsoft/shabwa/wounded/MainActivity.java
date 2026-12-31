package com.hussamsoft.shabwa.wounded;

import android.Manifest;
import android.annotation.SuppressLint;
import android.annotation.TargetApi;
import android.net.NetworkInfo;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.FileProvider;
import android.content.pm.ActivityInfo;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import java.util.concurrent.Executor;


import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends AppCompatActivity {

    private static final String SYSTEM_URL = "https://dr-hatem.com/";
    private static final int REQ_PERMISSIONS = 1001;

    private WebView webView;
    private LinearLayout splashOverlay;
    private LinearLayout offlineOverlay;
    private ValueCallback<Uri[]> filePathCallback;
    private Uri pendingCameraPhotoUri;
    private PermissionRequest pendingWebPermissionRequest;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private static final String NOTIF_CHANNEL_ID = "hussamsoft_sync_alerts";
    private volatile boolean useBundledOfflineFallback = false;
    private volatile boolean liveMirrorSyncInProgress = false;

    // 1. Native Full-Screen Barcode & QR Scanner (ZXing Embedded — Offline & Ultra-Fast)
    private final ActivityResultLauncher<ScanOptions> barcodeLauncher =
            registerForActivityResult(new ScanContract(), result -> {
                if (result != null && result.getContents() != null) {
                    String scanned = result.getContents().trim();
                    if (!scanned.isEmpty() && webView != null) {
                        String quoted = JSONObject.quote(scanned);
                        webView.post(() -> webView.evaluateJavascript(
                                "if(typeof window.onNativeBarcodeScanned==='function'){window.onNativeBarcodeScanned(" + quoted + ");}",
                                null
                        ));
                    }
                }
            });

    // 2. File & Direct Camera Picker for WebView <input type="file">
    private final ActivityResultLauncher<Intent> fileChooserLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (filePathCallback == null) return;
                Uri[] results = null;
                if (result.getResultCode() == Activity.RESULT_OK) {
                    Intent data = result.getData();
                    if (data != null && (data.getData() != null || data.getClipData() != null)) {
                        if (data.getClipData() != null) {
                            int count = data.getClipData().getItemCount();
                            results = new Uri[count];
                            for (int i = 0; i < count; i++) {
                                results[i] = data.getClipData().getItemAt(i).getUri();
                            }
                        } else if (data.getData() != null) {
                            results = new Uri[]{data.getData()};
                        }
                    } else if (pendingCameraPhotoUri != null) {
                        results = new Uri[]{pendingCameraPhotoUri};
                    }
                }
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
                pendingCameraPhotoUri = null;
            });

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        webView = findViewById(R.id.webView);
        splashOverlay = findViewById(R.id.splashOverlay);
        offlineOverlay = findViewById(R.id.offlineOverlay);
        Button btnRetry = findViewById(R.id.btnRetry);

        btnRetry.setOnClickListener(v -> {
            useBundledOfflineFallback = false;
            offlineOverlay.setVisibility(View.GONE);
            splashOverlay.setVisibility(View.VISIBLE);
            try { webView.clearCache(true); } catch (Exception ignored) {}
            applyCacheModeForConnectivity();
            webView.loadUrl(SYSTEM_URL);
            syncCloudMirrorInBackground(false);
        });

        requestRequiredPermissions();
        configureWebView();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    finish();
                }
            }
        });

        createNotificationChannel();
        registerNetworkMonitor();
        applyCacheModeForConnectivity();
        webView.loadUrl(SYSTEM_URL);
        if (isNetworkConnected()) {
            syncCloudMirrorInBackground(false);
        }
    }

    private void requestRequiredPermissions() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.BLUETOOTH_CONNECT);
            }
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), REQ_PERMISSIONS);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_PERMISSIONS && pendingWebPermissionRequest != null) {
            PermissionRequest req = pendingWebPermissionRequest;
            pendingWebPermissionRequest = null;
            runOnUiThread(() -> req.grant(req.getResources()));
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);
        ws.setLoadWithOverviewMode(true);
        ws.setUseWideViewPort(true);
        ws.setSupportZoom(true);
        ws.setBuiltInZoomControls(true);
        ws.setDisplayZoomControls(false);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        ws.setAllowFileAccessFromFileURLs(false);
        ws.setAllowUniversalAccessFromFileURLs(false);
        ws.setUserAgentString(ws.getUserAgentString() + " HussamSoft-Android-APK/16.24-CloudLive");
        WebView.setWebContentsDebuggingEnabled(false);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        // Expose Native Bridges to v15.9.7 Web App
        webView.addJavascriptInterface(new ScannerBridge(), "HussamAndroidScanner");
        webView.addJavascriptInterface(new PrintAndDownloadBridge(), "HussamAndroidPrint");
        webView.addJavascriptInterface(new NativeNotifyBridge(), "HussamAndroidNotify");
        webView.addJavascriptInterface(new BiometricBridge(), "AndroidBiometric");
        webView.addJavascriptInterface(new ViewportBridge(), "AndroidBridge");
        webView.addJavascriptInterface(new CloudUpdaterBridge(), "HussamAndroidUpdater");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (splashOverlay != null) splashOverlay.setVisibility(View.GONE);
                injectNativePrintAndBlobDownloadHelper();
                if (isNetworkConnected() && !useBundledOfflineFallback) {
                    syncCloudMirrorInBackground(false);
                }
            }

            private WebResourceResponse serveBundledOfflineAsset(Uri uri) {
                try {
                    if (uri == null) return null;
                    String reqHost = uri.getHost();
                    Uri sysUri = Uri.parse(SYSTEM_URL);
                    String sysHost = sysUri != null ? sysUri.getHost() : "";
                    if (reqHost == null || sysHost == null) return null;
                    String bareSys = sysHost.replaceFirst("^www\\.", "");
                    String bareReq = reqHost.replaceFirst("^www\\.", "");
                    if (!bareSys.equalsIgnoreCase(bareReq)) return null;

                    String path = uri.getPath();
                    if (path == null) path = "/";
                    if (path.contains("/api/") || path.endsWith(".php")) return null;

                    String assetPath = null;
                    String mime = "application/octet-stream";
                    if ("/".equals(path) || path.isEmpty() || "/index.html".equalsIgnoreCase(path)) {
                        assetPath = "offline_web/index.html";
                        mime = "text/html";
                    } else if ("/manifest.json".equalsIgnoreCase(path)) {
                        assetPath = "offline_web/manifest.json";
                        mime = "application/manifest+json";
                    } else if ("/sw.js".equalsIgnoreCase(path)) {
                        assetPath = "offline_web/sw.js";
                        mime = "application/javascript";
                    } else if (path.startsWith("/assets/") && !path.contains("..")) {
                        assetPath = "offline_web" + path;
                        if (path.endsWith(".png")) mime = "image/png";
                        else if (path.endsWith(".ico")) mime = "image/x-icon";
                        else if (path.endsWith(".svg")) mime = "image/svg+xml";
                        else if (path.endsWith(".jpg") || path.endsWith(".jpeg")) mime = "image/jpeg";
                    }
                    if (assetPath == null) return null;
                    String relMirror = assetPath.replaceFirst("^offline_web/", "");
                    File liveFile = new File(getLiveCloudCacheDir(), relMirror);
                    if (liveFile.exists() && liveFile.isFile() && liveFile.length() > 20) {
                        return new WebResourceResponse(mime, "UTF-8", new FileInputStream(liveFile));
                    }
                    InputStream is = getAssets().open(assetPath);
                    return new WebResourceResponse(mime, "UTF-8", is);
                } catch (Exception ignored) {
                    return null;
                }
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request != null && "GET".equalsIgnoreCase(request.getMethod())) {
                    if (!isNetworkConnected() || useBundledOfflineFallback) {
                        WebResourceResponse offlineResp = serveBundledOfflineAsset(request.getUrl());
                        if (offlineResp != null) {
                            return offlineResp;
                        }
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            private void handleMainFrameError(WebView view) {
                if (!useBundledOfflineFallback) {
                    useBundledOfflineFallback = true;
                    view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                    view.loadUrl(SYSTEM_URL);
                    return;
                }
                if (splashOverlay != null) splashOverlay.setVisibility(View.GONE);
                if (offlineOverlay != null) offlineOverlay.setVisibility(View.VISIBLE);
            }

            @TargetApi(Build.VERSION_CODES.M)
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    handleMainFrameError(view);
                }
            }

            @SuppressWarnings("deprecation")
            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                super.onReceivedError(view, errorCode, description, failingUrl);
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                    handleMainFrameError(view);
                }
            }

            @TargetApi(Build.VERSION_CODES.M)
            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                super.onReceivedHttpError(view, request, errorResponse);
                if (request != null && request.isForMainFrame() && errorResponse != null && errorResponse.getStatusCode() >= 500) {
                    handleMainFrameError(view);
                }
            }

            private boolean handleUrlNavigation(Uri uri) {
                if (uri == null) return true;
                String scheme = uri.getScheme();
                String host = uri.getHost();
                if ("tel".equalsIgnoreCase(scheme) || "mailto".equalsIgnoreCase(scheme) || "whatsapp".equalsIgnoreCase(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {}
                    return true;
                }
                // Strict Host Whitelist: Only dr-hatem.com over HTTPS is allowed inside WebView
                if (("https".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) && host != null
                        && ("dr-hatem.com".equalsIgnoreCase(host) || "www.dr-hatem.com".equalsIgnoreCase(host))) {
                    return false;
                }
                return true;
            }

            @TargetApi(Build.VERSION_CODES.N)
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUrlNavigation(request != null ? request.getUrl() : null);
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrlNavigation(url != null ? Uri.parse(url) : null);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(request.getResources());
                    } else {
                        pendingWebPermissionRequest = request;
                        ActivityCompat.requestPermissions(MainActivity.this, new String[]{Manifest.permission.CAMERA}, REQ_PERMISSIONS);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;

                Intent cameraIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                if (cameraIntent.resolveActivity(getPackageManager()) != null) {
                    try {
                        File photoFile = File.createTempFile("hs_cap_", ".jpg", getCacheDir());
                        pendingCameraPhotoUri = FileProvider.getUriForFile(
                                MainActivity.this,
                                getPackageName() + ".fileprovider",
                                photoFile
                        );
                        cameraIntent.putExtra(MediaStore.EXTRA_OUTPUT, pendingCameraPhotoUri);
                        cameraIntent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    } catch (Exception e) {
                        cameraIntent = null;
                        pendingCameraPhotoUri = null;
                    }
                } else {
                    cameraIntent = null;
                }

                // If HTML input explicitly requests camera capture (capture="environment"), open camera immediately
                if (params != null && params.isCaptureEnabled() && cameraIntent != null) {
                    fileChooserLauncher.launch(cameraIntent);
                    return true;
                }

                Intent contentIntent = new Intent(Intent.ACTION_GET_CONTENT);
                contentIntent.addCategory(Intent.CATEGORY_OPENABLE);
                contentIntent.setType("*/*");

                Intent chooser = new Intent(Intent.ACTION_CHOOSER);
                chooser.putExtra(Intent.EXTRA_INTENT, contentIntent);
                chooser.putExtra(Intent.EXTRA_TITLE, "اختر ملفاً أو التقط صورة بالكاميرا");
                if (cameraIntent != null) {
                    chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{cameraIntent});
                }

                try {
                    fileChooserLauncher.launch(chooser);
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
                return true;
            }
        });
    }

    // Intercept window.print() -> Android Native PrintManager & Blob/DataURL downloads -> Downloads folder
    private void injectNativePrintAndBlobDownloadHelper() {
        String js = "(function(){"
                + "if(window.__hsAndroidBridged)return; window.__hsAndroidBridged=true;"
                + "window.print=function(){if(window.HussamAndroidPrint){window.HussamAndroidPrint.printPage();}};"
                + "var origClick=HTMLAnchorElement.prototype.click;"
                + "HTMLAnchorElement.prototype.click=function(){"
                + "  try{"
                + "    var href=this.getAttribute('href')||'';"
                + "    var dl=this.getAttribute('download')||'';"
                + "    if(dl && (href.startsWith('blob:') || href.startsWith('data:')) && window.HussamAndroidPrint){"
                + "      if(href.startsWith('data:')){"
                + "        window.HussamAndroidPrint.saveBase64File(href, dl);"
                + "        return;"
                + "      }"
                + "      fetch(href).then(function(r){return r.blob();}).then(function(b){"
                + "        var fr=new FileReader();"
                + "        fr.onloadend=function(){ window.HussamAndroidPrint.saveBase64File(fr.result, dl); };"
                + "        fr.readAsDataURL(b);"
                + "      }).catch(function(){});"
                + "      return;"
                + "    }"
                + "  }catch(e){}"
                + "  return origClick.apply(this, arguments);"
                + "};"
                + "})();";
        webView.evaluateJavascript(js, null);
    }

    // Bridge 1: Native Barcode Scanner (auto-detected by v15.9.7!)
    private class ScannerBridge {
        @JavascriptInterface
        public void openScanner() {
            runOnUiThread(() -> {
                ScanOptions opts = new ScanOptions();
                opts.setDesiredBarcodeFormats(ScanOptions.ALL_CODE_TYPES);
                opts.setPrompt("وجّه الكاميرا نحو الباركود أو رمز السند — شعبة الخدمات الطبية");
                opts.setCameraId(0);
                opts.setBeepEnabled(true);
                opts.setBarcodeImageEnabled(false);
                opts.setOrientationLocked(false);
                barcodeLauncher.launch(opts);
            });
        }
    }

    // Bridge 2: Native Android PrintManager + Downloads Saver (Excel / PDF / Encrypted Backup)
    private class PrintAndDownloadBridge {
        @JavascriptInterface
        public void printPage() {
            runOnUiThread(() -> {
                try {
                    PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                    if (pm != null && webView != null) {
                        String jobName = "HussamSoft_Shabwa_Print";
                        PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(jobName);
                        pm.print(jobName, adapter, new PrintAttributes.Builder().build());
                    }
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "تعذّر فتح نافذة الطباعة: " + e.getMessage(), Toast.LENGTH_LONG).show();
                }
            });
        }

        private WebView printWebViewRef = null;

        @JavascriptInterface
        public void printHtml(String fullHtml) {
            runOnUiThread(() -> {
                try {
                    if (fullHtml == null || fullHtml.trim().isEmpty()) {
                        printPage();
                        return;
                    }
                    WebView pwv = new WebView(MainActivity.this);
                    pwv.getSettings().setJavaScriptEnabled(false);
                    pwv.setWebViewClient(new WebViewClient() {
                        @Override
                        public void onPageFinished(WebView view, String url) {
                            try {
                                PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                                if (pm != null) {
                                    String jobName = "HussamSoft_Shabwa_Report";
                                    PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(jobName);
                                    pm.print(jobName, adapter, new PrintAttributes.Builder().build());
                                }
                            } catch (Exception ex) {
                                Toast.makeText(MainActivity.this, "تعذّر فتح معاينة الطباعة: " + ex.getMessage(), Toast.LENGTH_LONG).show();
                            }
                            printWebViewRef = null;
                        }
                    });
                    printWebViewRef = pwv;
                    pwv.loadDataWithBaseURL(SYSTEM_URL, fullHtml, "text/html", "UTF-8", null);
                } catch (Exception e) {
                    printPage();
                }
            });
        }

        @JavascriptInterface
        public void saveBase64File(String dataUrl, String fileName) {
            runOnUiThread(() -> {
                try {
                    if (dataUrl == null || !dataUrl.contains(",")) return;
                    String header = dataUrl.substring(0, dataUrl.indexOf(","));
                    String base64 = dataUrl.substring(dataUrl.indexOf(",") + 1);
                    String mime = "application/octet-stream";
                    if (header.contains(":") && header.contains(";")) {
                        mime = header.substring(header.indexOf(":") + 1, header.indexOf(";"));
                    }
                    byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                    String safeName = (fileName == null || fileName.trim().isEmpty()) ? ("HussamSoft_" + System.currentTimeMillis() + ".bin") : fileName.trim();

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        ContentValues cv = new ContentValues();
                        cv.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                        cv.put(MediaStore.Downloads.MIME_TYPE, mime);
                        cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/HussamSoft");
                        ContentResolver cr = getContentResolver();
                        Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                        if (uri != null) {
                            try (OutputStream os = cr.openOutputStream(uri)) {
                                if (os != null) os.write(bytes);
                            }
                        }
                    } else {
                        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "HussamSoft");
                        if (!dir.exists()) dir.mkdirs();
                        File out = new File(dir, safeName);
                        try (FileOutputStream fos = new FileOutputStream(out)) {
                            fos.write(bytes);
                        }
                    }
                    Toast.makeText(MainActivity.this, "✅ تم حفظ الملف في التنزيلات (Downloads/HussamSoft): " + safeName, Toast.LENGTH_LONG).show();
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "⚠️ تعذّر حفظ الملف: " + e.getMessage(), Toast.LENGTH_LONG).show();
                }
            });
        }
    }

    @SuppressWarnings("deprecation")
    private boolean isNetworkConnected() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network net = cm.getActiveNetwork();
                if (net == null) return false;
                NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
            } else {
                NetworkInfo info = cm.getActiveNetworkInfo();
                return info != null && info.isConnected();
            }
        } catch (Exception e) {
            return false;
        }
    }

    private void applyCacheModeForConnectivity() {
        if (webView == null) return;
        webView.getSettings().setCacheMode(
                isNetworkConnected() ? WebSettings.LOAD_NO_CACHE : WebSettings.LOAD_CACHE_ELSE_NETWORK
        );
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(
                        NOTIF_CHANNEL_ID,
                        "إشعارات المزامنة والتنبيهات — شعبة الخدمات الطبية",
                        NotificationManager.IMPORTANCE_HIGH
                );
                ch.setDescription("تنبيهات رفع البيانات التلقائي عند عودة الإنترنت وإشعارات النظام");
                nm.createNotificationChannel(ch);
            }
        }
    }

    private void registerNetworkMonitor() {
        try {
            connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (connectivityManager == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    runOnUiThread(() -> {
                        if (webView != null) {
                            useBundledOfflineFallback = false;
                            webView.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
                            syncCloudMirrorInBackground(false);
                            if (offlineOverlay != null && offlineOverlay.getVisibility() == View.VISIBLE) {
                                offlineOverlay.setVisibility(View.GONE);
                                splashOverlay.setVisibility(View.VISIBLE);
                                webView.loadUrl(SYSTEM_URL);
                            } else {
                                webView.evaluateJavascript(
                                        "if(typeof window.v163OnNativeNetworkRestored==='function'){window.v163OnNativeNetworkRestored();}",
                                        null
                                );
                            }
                        }
                    });
                }
            };
            NetworkRequest req = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            connectivityManager.registerNetworkCallback(req, networkCallback);
        } catch (Exception ignored) {}
    }

    @Override
    protected void onDestroy() {
        try {
            if (connectivityManager != null && networkCallback != null) {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            }
        } catch (Exception ignored) {}
        super.onDestroy();
    }

    // Bridge 3: Native Android System Notification Bar for Offline-to-Online Auto-Sync Alerts
    private class NativeNotifyBridge {
        @JavascriptInterface
        public void show(String title, String body) {
            runOnUiThread(() -> {
                try {
                    NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                    if (nm == null) return;
                    NotificationCompat.Builder b = new NotificationCompat.Builder(MainActivity.this, NOTIF_CHANNEL_ID)
                            .setSmallIcon(R.mipmap.ic_launcher)
                            .setContentTitle(title != null ? title : "قيادة القوات المشتركة - قوات دفاع شبوة - شعبة الخدمات الطبية")
                            .setContentText(body != null ? body : "")
                            .setStyle(new NotificationCompat.BigTextStyle().bigText(body != null ? body : ""))
                            .setPriority(NotificationCompat.PRIORITY_HIGH)
                            .setAutoCancel(true);
                    nm.notify((int)(System.currentTimeMillis() % 100000), b.build());
                } catch (Exception ignored) {}
            });
        }
    }

    // Bridge 4: Native Android BiometricPrompt (Fingerprint / Face Unlock)
    private class BiometricBridge {
        @JavascriptInterface
        public String isAvailable() {
            try {
                BiometricManager bm = BiometricManager.from(MainActivity.this);
                int can = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                return (can == BiometricManager.BIOMETRIC_SUCCESS) ? "true" : "false";
            } catch (Exception e) {
                return "false";
            }
        }

        @JavascriptInterface
        public void authenticate(String title, String subtitle) {
            runOnUiThread(() -> {
                try {
                    Executor executor = ContextCompat.getMainExecutor(MainActivity.this);
                    BiometricPrompt prompt = new BiometricPrompt(MainActivity.this, executor, new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            super.onAuthenticationSucceeded(result);
                            sendBioResult(true, "ok");
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                            super.onAuthenticationError(errorCode, errString);
                            sendBioResult(false, errString != null ? errString.toString() : "تم الإلغاء");
                        }

                        @Override
                        public void onAuthenticationFailed() {
                            super.onAuthenticationFailed();
                        }
                    });
                    BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                            .setTitle(title != null && !title.isEmpty() ? title : "التحقق بالبصمة — قيادة القوات المشتركة")
                            .setSubtitle(subtitle != null ? subtitle : "ضع بصمتك للدخول السريع")
                            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                            .build();
                    prompt.authenticate(info);
                } catch (Exception e) {
                    sendBioResult(false, "تعذر فتح نافذة البصمة");
                }
            });
        }

        private void sendBioResult(boolean ok, String msg) {
            if (webView == null) return;
            String qMsg = JSONObject.quote(msg != null ? msg : "");
            webView.post(() -> webView.evaluateJavascript(
                    "if(typeof window.v165OnNativeBiometricResult==='function'){window.v165OnNativeBiometricResult(" + (ok ? "true" : "false") + "," + qMsg + ");}",
                    null
            ));
        }
    }

    // Bridge 5: Responsive Orientation & Fullscreen Controller for Phones & Tablets
    private class ViewportBridge {
        @JavascriptInterface
        public void setOrientation(String mode) {
            runOnUiThread(() -> {
                try {
                    if ("landscape".equals(mode)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                    else if ("portrait".equals(mode)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                    else setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void setFullscreen(boolean enable) {
            runOnUiThread(() -> {
                try {
                    View decor = getWindow().getDecorView();
                    if (enable) {
                        decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
                    } else {
                        decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
                    }
                } catch (Exception ignored) {}
            });
        }
    }

    // =========================================================================
    // V16.24 PERMANENT CLOUD-LIVE MIRROR & AUTO-UPDATER (ZERO REBUILD NEEDED)
    // =========================================================================
    private File getLiveCloudCacheDir() {
        File dir = new File(getFilesDir(), "live_cloud_cache");
        if (!dir.exists()) {
            try { dir.mkdirs(); } catch (Exception ignored) {}
        }
        return dir;
    }

    private String readSmallTextFile(File f) {
        try {
            if (!f.exists() || f.length() > 4096) return "";
            FileInputStream fis = new FileInputStream(f);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[1024];
            int n;
            while ((n = fis.read(buf)) != -1) bos.write(buf, 0, n);
            fis.close();
            return new String(bos.toByteArray(), StandardCharsets.UTF_8).trim();
        } catch (Exception e) {
            return "";
        }
    }

    private void writeBytesAtomically(File target, byte[] data) throws Exception {
        File parent = target.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        File tmp = new File(target.getAbsolutePath() + ".tmp");
        FileOutputStream fos = new FileOutputStream(tmp);
        fos.write(data);
        fos.flush();
        fos.close();
        if (target.exists()) target.delete();
        if (!tmp.renameTo(target)) {
            FileOutputStream fos2 = new FileOutputStream(target);
            fos2.write(data);
            fos2.flush();
            fos2.close();
            tmp.delete();
        }
    }

    private byte[] downloadCloudUrlBytes(String urlStr, int timeoutMs) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs + 4000);
            conn.setUseCaches(false);
            conn.setRequestProperty("Cache-Control", "no-cache, no-store");
            conn.setRequestProperty("Pragma", "no-cache");
            int code = conn.getResponseCode();
            if (code != 200) return null;
            InputStream is = conn.getInputStream();
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            is.close();
            return bos.toByteArray();
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        }
    }

    private void syncCloudMirrorInBackground(boolean forceDownload) {
        if (!isNetworkConnected()) return;
        if (liveMirrorSyncInProgress) return;
        liveMirrorSyncInProgress = true;
        Thread t = new Thread(() -> {
            try {
                File liveDir = getLiveCloudCacheDir();
                File sigFile = new File(liveDir, "build_sig.txt");
                File idxFile = new File(liveDir, "index.html");
                String baseUrl = SYSTEM_URL.endsWith("/") ? SYSTEM_URL : (SYSTEM_URL + "/");
                String remoteSig = "";

                byte[] verBytes = downloadCloudUrlBytes(baseUrl + "api/sync.php?action=app_version&_ota=" + System.currentTimeMillis(), 6000);
                if (verBytes != null && verBytes.length > 5) {
                    try {
                        JSONObject j = new JSONObject(new String(verBytes, StandardCharsets.UTF_8));
                        if (j.optBoolean("ok", false)) {
                            remoteSig = j.optString("buildSig", "");
                        }
                    } catch (Exception ignored) {}
                }

                String localSig = readSmallTextFile(sigFile);
                boolean needFetch = forceDownload || !idxFile.exists() || idxFile.length() < 50000
                        || (!remoteSig.isEmpty() && !remoteSig.equals(localSig));
                if (!needFetch) return;

                byte[] idxBytes = downloadCloudUrlBytes(baseUrl + "index.html?_ota=" + System.currentTimeMillis(), 12000);
                if (idxBytes != null && idxBytes.length > 50000) {
                    String head = new String(idxBytes, 0, Math.min(idxBytes.length, 512), StandardCharsets.UTF_8).toLowerCase();
                    if (head.contains("<!doctype") || head.contains("<html")) {
                        writeBytesAtomically(idxFile, idxBytes);
                        byte[] swBytes = downloadCloudUrlBytes(baseUrl + "sw.js?_ota=" + System.currentTimeMillis(), 6000);
                        if (swBytes != null && swBytes.length > 100) {
                            writeBytesAtomically(new File(liveDir, "sw.js"), swBytes);
                        }
                        byte[] mfBytes = downloadCloudUrlBytes(baseUrl + "manifest.json?_ota=" + System.currentTimeMillis(), 6000);
                        if (mfBytes != null && mfBytes.length > 20) {
                            writeBytesAtomically(new File(liveDir, "manifest.json"), mfBytes);
                        }
                        if (!remoteSig.isEmpty()) {
                            writeBytesAtomically(sigFile, remoteSig.getBytes(StandardCharsets.UTF_8));
                        }
                    }
                }
            } catch (Exception ignored) {
            } finally {
                liveMirrorSyncInProgress = false;
            }
        });
        t.setDaemon(true);
        t.start();
    }

    // Bridge 6: Permanent Cloud-Live Auto-Updater Bridge (APK never needs rebuilding for cloud edits)
    private class CloudUpdaterBridge {
        @JavascriptInterface
        public String getShellVersion() {
            return "16.24-CloudLive";
        }

        @JavascriptInterface
        public void syncOfflineMirrorNow() {
            syncCloudMirrorInBackground(false);
        }

        @JavascriptInterface
        public void applyCloudUpdate() {
            runOnUiThread(() -> {
                try {
                    useBundledOfflineFallback = false;
                    if (offlineOverlay != null) offlineOverlay.setVisibility(View.GONE);
                    if (splashOverlay != null) splashOverlay.setVisibility(View.VISIBLE);
                    if (webView != null) {
                        webView.clearCache(true);
                        webView.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
                        String baseUrl = SYSTEM_URL.endsWith("/") ? SYSTEM_URL : (SYSTEM_URL + "/");
                        webView.loadUrl(baseUrl + "?_ota=" + System.currentTimeMillis());
                    }
                    syncCloudMirrorInBackground(true);
                } catch (Exception ignored) {}
            });
        }
    }

}
