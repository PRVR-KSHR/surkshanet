package com.surakshanet.police;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SurakshaDevicePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
