package de.stageboard.app;

import android.app.Activity;
import android.content.Intent;
import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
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
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

/**
 * Saving a file the app made (#1097, the band backup): the WebView ignores a download link, so
 * "Sicherung herunterladen" reported success and saved nothing. The page hands the bytes over in
 * pieces, base64 (begin, append…, finish) - a band with its tracks is hundreds of MB, far too big
 * for one bridge message - into a file in the app's cache; only finish opens Android's "Save as"
 * (Files, Drive, a USB stick) and copies it there, so a backup that failed half way never asks
 * where to put it (cancel). The cache file is removed either way.
 *
 * Automatic backups (#363): `pickFolder` lets the person choose a folder once (internal storage, SD
 * card, USB stick); Android keeps the permission. `finish` with that `folder` then writes the file
 * there without a dialog and keeps only the newest `keep` files whose name ends in `pruneSuffix` -
 * the device's own automatic backups of that band, never a file someone saved by hand.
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
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "folderPicked");
    }

    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri tree = result.getData() == null ? null : result.getData().getData();
        JSObject answer = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || tree == null) {
            call.resolve(answer);
            return;
        }
        try {
            getContext().getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (SecurityException e) {
            call.reject("Ordner nicht freigegeben: " + e.getMessage());
            return;
        }
        answer.put("uri", tree.toString());
        answer.put("name", folderName(tree));
        call.resolve(answer);
    }

    /** Can the app still write into the chosen folder (stick pulled, permission gone)? */
    @PluginMethod
    public void checkFolder(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("ok", folderDocument(call.getString("folder", "")) != null);
        call.resolve(answer);
    }

    @PluginMethod
    public void finish(PluginCall call) {
        if (pending == null) {
            call.reject("begin fehlt");
            return;
        }
        String folder = call.getString("folder");
        if (folder != null && !folder.isEmpty()) {
            writeIntoFolder(call, folder);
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

    /** The chosen folder as a document, or null when it is gone or no longer ours. */
    private Uri folderDocument(String folder) {
        try {
            Uri tree = Uri.parse(folder);
            Uri doc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
            try (Cursor c = getContext().getContentResolver().query(doc, new String[] { DocumentsContract.Document.COLUMN_FLAGS }, null, null, null)) {
                if (c == null || !c.moveToFirst()) return null;
                return (c.getInt(0) & DocumentsContract.Document.FLAG_DIR_SUPPORTS_CREATE) != 0 ? doc : null;
            }
        } catch (RuntimeException e) {
            return null;
        }
    }

    private String folderName(Uri tree) {
        Uri doc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        try (Cursor c = getContext().getContentResolver().query(doc, new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (RuntimeException ignored) {
            // The name only labels the folder in the app.
        }
        return tree.getLastPathSegment();
    }

    private void writeIntoFolder(PluginCall call, String folder) {
        ContentResolver resolver = getContext().getContentResolver();
        Uri dir = folderDocument(folder);
        if (dir == null) {
            discardPending();
            call.reject("Sicherungsordner nicht erreichbar");
            return;
        }
        Uri created;
        try {
            created = DocumentsContract.createDocument(resolver, dir, pendingMime, pendingName);
            if (created == null) throw new IOException("nicht angelegt");
            try (InputStream in = new FileInputStream(pending); OutputStream out = resolver.openOutputStream(created)) {
                if (out == null) throw new IOException("Ziel nicht beschreibbar");
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            }
        } catch (IOException | RuntimeException e) {
            discardPending();
            call.reject("Nicht gespeichert: " + e.getMessage());
            return;
        }
        String name = pendingName;
        discardPending();
        String suffix = call.getString("pruneSuffix");
        int keep = call.getInt("keep", 0);
        if (suffix != null && !suffix.isEmpty() && keep > 0) prune(resolver, Uri.parse(folder), suffix, keep);
        JSObject answer = new JSObject();
        answer.put("saved", true);
        answer.put("name", name);
        call.resolve(answer);
    }

    /** Keeps the newest `keep` files ending in `suffix` - names start with the date, so by name is by age. */
    private void prune(ContentResolver resolver, Uri tree, String suffix, int keep) {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        List<String[]> matching = new ArrayList<>();
        try (Cursor c = resolver.query(children, new String[] { DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
            while (c != null && c.moveToNext()) {
                String name = c.getString(1);
                if (name != null && name.endsWith(suffix)) matching.add(new String[] { name, c.getString(0) });
            }
        } catch (RuntimeException e) {
            return;
        }
        Collections.sort(matching, (a, b) -> b[0].compareTo(a[0]));
        for (int i = keep; i < matching.size(); i++) {
            try {
                DocumentsContract.deleteDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, matching.get(i)[1]));
            } catch (IOException | RuntimeException ignored) {
                // An old backup that stays is no harm; the next run tries again.
            }
        }
    }

    private void discardPending() {
        if (pending != null && pending.exists() && !pending.delete()) pending.deleteOnExit();
        pending = null;
        pendingName = null;
        pendingMime = null;
    }
}
