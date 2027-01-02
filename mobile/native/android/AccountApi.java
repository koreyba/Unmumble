package online.unmumble.app;

import android.content.Context;
import com.getcapacitor.JSObject;
import java.io.IOException;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import okhttp3.Call;
import okhttp3.ConnectionPool;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.json.JSONObject;

final class AccountApi {
    private static final OkHttpClient client = new OkHttpClient.Builder()
        // Retire idle sockets before the five-second keep-alive expires. Never replay a write.
        .connectionPool(new ConnectionPool(5, 4, TimeUnit.SECONDS))
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .readTimeout(100, TimeUnit.SECONDS).build();
    private static final OkHttpClient reads = client.newBuilder().retryOnConnectionFailure(true).build();
    private static final MediaType JSON = MediaType.get("application/json");
    private final DeviceSession session;
    final String origin;

    AccountApi(Context context) {
        session = new DeviceSession(context);
        origin = context.getString(R.string.api_origin);
    }

    String account() { return session.read(); }
    String study() { return session.study(); }
    void setStudy(String code) { session.setStudy(code); }

    static String studyPath(String path, String study) {
        return "en".equals(study) ? path : path + (path.contains("?") ? "&" : "?") + "study=" + study;
    }

    void exchange(String code, String verifier) throws Exception {
        JSONObject data = new JSONObject().put("code", code).put("verifier", verifier);
        Request request = new Request.Builder().url(origin + "/api/mobile/exchange")
            .post(RequestBody.create(data.toString(), JSON)).build();
        try (Response response = client.newCall(request).execute()) {
            if (!response.isSuccessful()) throw new IOException();
            session.save(new JSONObject(response.body().string()).getString("token"));
        }
    }

    JSObject request(String method, String path, String data, String token) throws Exception {
        return request(method, path, data, token, null);
    }

    private Request.Builder authenticatedRequest(String path, String token) {
        if (!path.startsWith("/api/") || path.contains("\\") || path.contains("..")
            || path.contains("#") || path.startsWith("/api/mobile/")) throw new IllegalArgumentException();
        Request.Builder builder = new Request.Builder().url(origin + path);
        if (!token.isEmpty()) builder.header("Cookie", "__Host-unmumble_session=" + token);
        builder.header("Origin", origin);
        return builder;
    }

    Call reviewCount(String zone, String token, String study) {
        String path = "/api/practice-memory?practiceBoard=count-v1&timeZone=" + android.net.Uri.encode(zone);
        return reads.newCall(authenticatedRequest(studyPath(path, study), token).build());
    }

    JSObject request(String method, String path, String data, String token, Consumer<String> onLine) throws Exception {
        Request.Builder builder = authenticatedRequest(path, token);
        boolean stream = onLine != null && method.equals("POST") && path.matches("/api/ai/chats/[^/?]+/messages");
        if (stream) builder.header("Accept", "text/event-stream");
        RequestBody body = data == null ? null : RequestBody.create(data, JSON);
        if (body == null && (method.equals("POST") || method.equals("PUT") || method.equals("PATCH"))) {
            body = RequestBody.create("", JSON);
        }
        OkHttpClient transport = method.equals("GET") ? reads : client;
        try (Response response = transport.newCall(builder.method(method, body).build()).execute()) {
            if (response.isRedirect()) throw new IOException();
            if ((path.equals("/api/logout") || path.equals("/api/delete-account"))
                && method.equals("POST") && response.isSuccessful()
                && token.equals(session.read())) session.clear();
            JSObject result = new JSObject();
            result.put("status", response.code());
            result.put("contentType", response.header("Content-Type"));
            if (stream && response.code() == 200 && response.header("Content-Type", "").startsWith("text/event-stream")) {
                var source = response.body().source();
                String line;
                while ((line = source.readUtf8Line()) != null) {
                    if (line.startsWith("data:")) onLine.accept(line);
                }
            } else {
                result.put("body", response.body().string());
            }
            return result;
        }
    }
}
