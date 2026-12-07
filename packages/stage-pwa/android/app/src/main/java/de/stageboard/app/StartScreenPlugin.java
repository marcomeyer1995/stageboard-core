package de.stageboard.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The page's start screen tells the app it has drawn the logo (#783, index.html). The native start
 * animation (StartCover) stays over it until both are through; the call answers once the cover is gone,
 * so the page lifts its own start screen only then.
 */
@CapacitorPlugin(name = "StartScreen")
public class StartScreenPlugin extends Plugin {
    @PluginMethod
    public void shown(PluginCall call) {
        if (getActivity() instanceof MainActivity) ((MainActivity) getActivity()).startScreenShown(call::resolve);
        else call.resolve();
    }
}
