package de.stageboard.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;

/**
 * Saving a file the app made (#1097, the band backup): the WebView ignores a download link, so
 * "Sicherung herunterladen" reported success and saved nothing. The page hands the bytes over in
 * pieces, base64 (begin, append…, finish) - a band with its tracks is hundreds of MB, far too big
 * for one bridge message - into a file in the app's cache; only finish opens Android's "Save as"
 * (Files, Drive, a USB stick) and copies it there, so a backup that failed half way never asks
 * where to put it (cancel). The cache file is removed either way.
 */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {
    private File pending;
    private String pendingName;
    private String pendingMime;

    @PluginMethod
    public void begin(PluginCall call) {
        String name = call.getString("name");
        if (name == null || name.isEmpty()) {
            call.reject("name fehlt");
            return;
        }
        discardPending();
        File dir = new File(getContext().getCacheDir(), "save");
        if (!dir.isDirectory() && !dir.mkdirs()) {
            call.reject("Kein Platz für die Datei");
            return;
        }
        pending = new File(dir, UUID.randomUUID().toString());
        pendingName = name;
        pendingMime = call.getString("mimeType", "application/octet-stream");
        try {
            if (!pending.createNewFile()) throw new IOException("exists");
        } catch (IOException e) {
            discardPending();
            call.reject("Datei nicht angelegt: " + e.getMessage());
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void append(PluginCall call) {
        String data = call.getString("data", "");
        if (pending == null) {
            call.reject("begin fehlt");
            return;
        }
        try (OutputStream out = new FileOutputStream(pending, true)) {
            out.write(Base64.decode(data, Base64.DEFAULT));
        } catch (IOException | IllegalArgumentException e) {
            discardPending();
            call.reject("Schreiben fehlgeschlagen: " + e.getMessage());
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        discardPending();
        call.resolve();
    }

    @PluginMethod
    public void finish(PluginCall call) {
        if (pending == null) {
            call.reject("begin fehlt");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(pendingMime);
        intent.putExtra(Intent.EXTRA_TITLE, pendingName);
        startActivityForResult(call, intent, "saved");
    }

    @ActivityCallback
    private void saved(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri target = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || target == null) {
            discardPending();
            JSObject answer = new JSObject();
            answer.put("saved", false);
            call.resolve(answer);
            return;
        }
        try (InputStream in = new FileInputStream(pending); OutputStream out = getContext().getContentResolver().openOutputStream(target)) {
            if (out == null) throw new IOException("Ziel nicht beschreibbar");
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        } catch (IOException e) {
            discardPending();
            call.reject("Nicht gespeichert: " + e.getMessage());
            return;
        }
        discardPending();
        JSObject answer = new JSObject();
        answer.put("saved", true);
        call.resolve(answer);
    }

    private void discardPending() {
        if (pending != null && pending.exists() && !pending.delete()) pending.deleteOnExit();
        pending = null;
        pendingName = null;
        pendingMime = null;
    }
}
