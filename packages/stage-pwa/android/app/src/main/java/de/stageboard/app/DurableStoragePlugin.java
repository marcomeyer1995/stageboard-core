package de.stageboard.app;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Map;

/**
 * A key-value store for the settings that must survive a kill (#1162): the device's identity, the paired host, output route and
 * latency trim, the mix. The WebView writes localStorage to disk lazily, so a value set in the last seconds before Android kills the
 * process can be lost; here every write is committed before the call answers. The app keeps localStorage as its synchronous copy
 * and takes these values back into it at start (lib/durableStorage.ts).
 */
@CapacitorPlugin(name = "DurableStorage")
public class DurableStoragePlugin extends Plugin {
    private static final String VALUES = "durable-storage";
    /** Keys removed through this store, so a stale localStorage copy does not come back at start. */
    private static final String REMOVED = "durable-storage-removed";

    private SharedPreferences prefs(String name) {
        return getContext().getSharedPreferences(name, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || value == null) {
            call.reject("key and value needed");
            return;
        }
        boolean ok = prefs(VALUES).edit().putString(key, value).commit();
        prefs(REMOVED).edit().remove(key).commit();
        if (ok) call.resolve();
        else call.reject("not written");
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (key == null) {
            call.reject("key needed");
            return;
        }
        boolean ok = prefs(VALUES).edit().remove(key).commit();
        prefs(REMOVED).edit().putBoolean(key, true).commit();
        if (ok) call.resolve();
        else call.reject("not written");
    }

    /** Everything kept: `values` (key to string) and `removed` (keys). */
    @PluginMethod
    public void getAll(PluginCall call) {
        JSObject values = new JSObject();
        for (Map.Entry<String, ?> entry : prefs(VALUES).getAll().entrySet()) {
            if (entry.getValue() instanceof String) values.put(entry.getKey(), (String) entry.getValue());
        }
        JSArray removed = new JSArray();
        for (String key : prefs(REMOVED).getAll().keySet()) removed.put(key);
        JSObject result = new JSObject();
        result.put("values", values);
        result.put("removed", removed);
        call.resolve(result);
    }
}
