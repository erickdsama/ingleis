import 'package:flutter/foundation.dart';

/// Interface language. Same rule as the web app: it starts in Spanish and the profile moves it to
/// English when the evaluator measures B2 (or when the learner picks it). Copy is written inline as
/// `t('español', 'English')` so neither version can go missing.
final ValueNotifier<String> uiLang = ValueNotifier('es');

String t(String es, String en) => uiLang.value == 'en' ? en : es;

String shortDate(DateTime d) => uiLang.value == 'en' ? '${d.month}/${d.day}/${d.year}' : '${d.day}/${d.month}/${d.year}';
