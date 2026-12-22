package space.casulo.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugins próprios do Casulo (têm de ser registados antes de super.onCreate).
        registerPlugin(DiscreetIconPlugin.class);
        super.onCreate(savedInstanceState);
        // Tapjacking: ignora toques quando outra app desenha por cima do Casulo (por exemplo, uma
        // janela invisível a tentar fazer a pessoa carregar em "Apagar" ou ler o código).
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setFilterTouchesWhenObscured(true);
        }
    }
}
