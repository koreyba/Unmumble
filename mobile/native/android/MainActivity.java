package online.unmumble.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        registerPlugin(UnmumblePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
