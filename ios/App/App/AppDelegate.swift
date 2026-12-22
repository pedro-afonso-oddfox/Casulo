import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        excludeWebDataFromBackup()
        return true
    }

    /// Os dados do Casulo (cofre cifrado no IndexedDB do WebView) ficam só neste iPhone: fora das
    /// cópias do iCloud e do computador, como no Android (allowBackup="false"). Sem PIN, a chave do
    /// cofre vive ao lado dos dados, por isso uma cópia na nuvem permitiria lê-los.
    private func excludeWebDataFromBackup() {
        let fm = FileManager.default
        guard let library = fm.urls(for: .libraryDirectory, in: .userDomainMask).first else { return }
        for name in ["WebKit", "Caches", "Cookies"] {
            var url = library.appendingPathComponent(name, isDirectory: true)
            try? fm.createDirectory(at: url, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? url.setResourceValues(values)
        }
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

// MARK: - Plugins próprios do Casulo

/// Ícone discreto no ecrã principal. A Apple só deixa trocar o ícone (não o nome) e mostra
/// um aviso do sistema a confirmar a mudança. É a própria pessoa que escolhe, nas Definições.
@objc(DiscreetIconPlugin)
public class DiscreetIconPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DiscreetIconPlugin"
    public let jsName = "DiscreetIcon"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise)
    ]

    @objc func get(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve([
                "discreet": UIApplication.shared.alternateIconName == "Notas",
                "changesName": false
            ])
        }
    }

    @objc func set(_ call: CAPPluginCall) {
        let on = call.getBool("discreet") ?? false
        DispatchQueue.main.async {
            guard UIApplication.shared.supportsAlternateIcons else {
                call.reject("Este aparelho não permite trocar o ícone")
                return
            }
            let target: String? = on ? "Notas" : nil
            if UIApplication.shared.alternateIconName == target {
                call.resolve()
                return
            }
            UIApplication.shared.setAlternateIconName(target) { error in
                if let error = error { call.reject(error.localizedDescription) } else { call.resolve() }
            }
        }
    }
}

/// Controlador principal: regista os plugins próprios do Casulo.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(DiscreetIconPlugin())
    }
}
