import 'package:flutter_test/flutter_test.dart';
import 'package:ingleis/app.dart';
import 'package:ingleis/core/app_state.dart';
import 'package:ingleis/core/i18n.dart';
import 'package:ingleis/core/models.dart';
import 'package:ingleis/core/store.dart';
import 'package:material_ui/material_ui.dart';

import 'fakes.dart';

const profile = {'onboarded': true, 'role': 'nurse', 'goals': ['work'], 'comforts': ['slow'], 'interests': <String>[], 'level_declared': 'B1', 'ui_language': 'es', 'ui_language_mode': 'auto'};

Map<String, Object?> answers([Json over = const {}]) => {
  'GET /v1/health': {'status': 'ok'},
  'GET /v1/profile': profile,
  'GET /v1/today': {'mode': 'situation', 'minutes': 15, 'title': 'Job interview', 'detail': 'Con el foco de la semana', 'reviews': 2, 'plan': {'scenario': 'x'}},
  'GET /v1/plan': {'ready': false},
  'GET /v1/news': <Object>[],
  'GET /v1/sessions': [session(status: 'evaluated', activeMs: 60000)],
  'GET /v1/setup': {'voice_ready': true, 'keys': <Object>[]},
  'GET /v1/skills': <Object>[],
  ...over,
};

/// Opens the app on a small phone; any overflowing layout fails the test.
Future<(AppState, FakeServer, MemoryStore)> open(WidgetTester tester, {Map<String, Object?>? server, Map<String, String> saved = const {'server': 'https://ingleis.test', 'token': 't0k'}, String at = '/', Size size = const Size(360, 640)}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  addTearDown(() => uiLang.value = 'es');
  final s = FakeServer(server ?? answers()), store = MemoryStore(saved);
  final app = AppState(store, httpClient: s.client);
  await app.load();
  await tester.pumpWidget(IngleisApp(app: app, initial: at));
  await settle(tester);
  return (app, s, store);
}

/// Mascots never stop moving, so pumpAndSettle would wait forever.
Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Finder text(String s) => find.textContaining(RegExp(RegExp.escape(s), caseSensitive: false));

void main() {
  testWidgets('first run: server, then sign in, then home', (tester) async {
    final (_, server, store) = await open(tester, saved: {}, server: answers({'POST /v1/auth/login': {'access_token': 'new'}}));
    expect(text('¿Dónde vive tu Ingleis?'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'http://ingleis.example.com');
    await tester.tap(text('Conectar'));
    await settle(tester);
    expect(text('sin cifrar'), findsOneWidget);
    expect(server.calls, isEmpty);

    await tester.enterText(find.byType(TextField), '192.168.1.20:8088');
    await tester.tap(text('Conectar'));
    await settle(tester);
    expect(store.data['server'], 'http://192.168.1.20:8088');
    await tester.enterText(find.byType(TextField).first, 'ana@example.com');
    await tester.enterText(find.byType(TextField).last, 'secreta123');
    await tester.ensureVisible(find.text('ENTRAR'));
    await tester.tap(find.text('ENTRAR'));
    await settle(tester);
    expect(store.data['token'], 'new');
    expect(text('Job interview'), findsOneWidget);
  });

  testWidgets('home starts the session the server suggests', (tester) async {
    final (_, server, _) = await open(tester, server: answers({'POST /v1/sessions': session(), 'GET /v1/sessions/s1': session()}));
    await tester.tap(text('Job interview'));
    await settle(tester);
    expect(server.bodies('POST /v1/sessions').single, {'mode': 'situation', 'planned_minutes': 15, 'plan': {'scenario': 'x'}});
    expect(text('Empezar a hablar'), findsOneWidget);
  });

  testWidgets('a new account goes through onboarding first', (tester) async {
    await open(
      tester,
      at: '/progreso',
      server: answers({
        'GET /v1/profile': {...profile, 'onboarded': false},
        'GET /v1/onboarding/options': {'roles': [{'id': 'nurse', 'label': 'Salud'}], 'goals': <Object>[], 'comfort': <Object>[], 'interests': <Object>[]},
      }),
    );
    expect(text('¿A qué te dedicas?'), findsOneWidget);
  });

  testWidgets('an expired session goes back to sign in', (tester) async {
    final (app, _, store) = await open(tester, server: answers({'GET /v1/profile': 401}));
    expect(app.signedIn, isFalse);
    expect(store.data.containsKey('token'), isFalse);
    expect(text('Habla más inglés'), findsOneWidget);
  });

  testWidgets('no network at start: explains and tries again', (tester) async {
    var down = true;
    await open(tester, server: answers({'GET /v1/profile': (Json? _) => down ? 503 : profile}));
    expect(text('Job interview'), findsNothing);
    down = false;
    await tester.tap(find.textContaining(RegExp('otra vez|reintentar', caseSensitive: false)).last);
    await settle(tester);
    expect(text('Job interview'), findsOneWidget);
  });

  testWidgets('switches to English when the server says so', (tester) async {
    var lang = 'es';
    final (app, _, store) = await open(tester, server: answers({'GET /v1/profile': (Json? _) => {...profile, 'ui_language': lang}}));
    expect(text('Días seguidos'), findsOneWidget);
    lang = 'en';
    await app.refreshProfile();
    await settle(tester);
    expect(text('Días seguidos'), findsNothing);
    expect(store.data['lang'], 'en');
  });

  for (final path in ['/', '/practicar', '/progreso', '/repaso', '/perfil', '/perfil/llaves', '/practicar/situaciones']) {
    testWidgets('$path fits a small phone with large text', (tester) async {
      tester.platformDispatcher.textScaleFactorTestValue = 1.3;
      addTearDown(tester.platformDispatcher.clearAllTestValues);
      await open(
        tester,
        at: path,
        server: answers({
          'GET /v1/review': {'active': 0, 'mastered': 0, 'items': <Object>[]},
          'GET /v1/usage': {'month_usd': 1.2, 'budget_usd': 50, 'cheap': false},
          'GET /v1/situations': {'role': 'nurse', 'items': [{'id': 'x', 'title': 'Talk to a patient', 'who': 'You are the nurse', 'minutes': 15}]},
        }),
      );
      expect(tester.takeException(), isNull);
    });
  }
}
