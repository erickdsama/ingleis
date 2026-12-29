import 'package:material_ui/material_ui.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'app.dart';
import 'core/app_state.dart';
import 'core/store.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  LicenseRegistry.addLicense(() async* {
    for (final (font, file) in [('Barlow Condensed', 'barlowcondensed'), ('Inter', 'inter'), ('JetBrains Mono', 'jetbrainsmono')]) {
      yield LicenseEntryWithLineBreaks([font], await rootBundle.loadString('assets/fonts/OFL-$file.txt'));
    }
  });
  final app = AppState(SecureStore());
  await app.load();
  runApp(IngleisApp(app: app));
}
