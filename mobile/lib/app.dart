import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'core/app_state.dart';
import 'core/i18n.dart';
import 'screens/history.dart';
import 'screens/home.dart';
import 'screens/keys.dart';
import 'screens/login.dart';
import 'screens/onboarding.dart';
import 'screens/practice.dart';
import 'screens/profile.dart';
import 'screens/review.dart';
import 'screens/room.dart';
import 'screens/server.dart';
import 'screens/situations.dart';
import 'screens/summary.dart';
import 'ui/theme.dart';
import 'ui/widgets.dart';

/// Makes [AppState] reachable from any screen.
class AppScope extends InheritedNotifier<AppState> {
  const AppScope({super.key, required AppState app, required super.child}) : super(notifier: app);

  static AppState of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<AppScope>()!.notifier!;

  /// Without rebuilding when it changes; safe in initState and callbacks.
  static AppState read(BuildContext context) => context.getInheritedWidgetOfExactType<AppScope>()!.notifier!;
}

GoRouter buildRouter(AppState app, {String initial = '/'}) {
  GoRoute page(String path, Widget Function(GoRouterState s) build) => GoRoute(
    path: path,
    pageBuilder: (_, s) => CustomTransitionPage(
      key: s.pageKey,
      transitionDuration: const Duration(milliseconds: 220),
      transitionsBuilder: (_, a, _, child) => FadeTransition(opacity: CurvedAnimation(parent: a, curve: Curves.easeOut), child: child),
      child: build(s),
    ),
  );

  return GoRouter(
    initialLocation: initial,
    refreshListenable: app,
    redirect: (_, s) {
      final at = s.matchedLocation;
      if (!app.hasServer) return at == '/servidor' ? null : '/servidor';
      if (!app.signedIn) return at == '/entrar' || at == '/servidor' ? null : '/entrar';
      if (app.profile == null) return at == '/cargando' ? null : '/cargando';
      if (!app.profile!.onboarded) return at == '/onboarding' ? null : '/onboarding';
      return at == '/cargando' || at == '/entrar' || at == '/servidor' ? '/' : null;
    },
    routes: [
      page('/servidor', (_) => const ServerScreen()),
      page('/entrar', (_) => const LoginScreen()),
      page('/cargando', (_) => const _LoadProfile()),
      page('/onboarding', (s) => OnboardingScreen(editStep: int.tryParse(s.uri.queryParameters['paso'] ?? ''))),
      page('/', (_) => const HomeScreen()),
      page('/practicar', (s) => PracticeScreen(mode: s.uri.queryParameters['modo'], newsId: s.uri.queryParameters['noticia'])),
      page('/practicar/situaciones', (_) => const SituationsScreen()),
      page('/repaso', (_) => const ReviewScreen()),
      page('/progreso', (_) => const HistoryScreen()),
      page('/perfil', (_) => const ProfileScreen()),
      page('/perfil/llaves', (_) => const KeysScreen()),
      page('/sesion/:id', (s) => RoomScreen(id: s.pathParameters['id']!)),
      page('/sesion/:id/resumen', (s) => SummaryScreen(id: s.pathParameters['id']!)),
    ],
  );
}

class IngleisApp extends StatefulWidget {
  const IngleisApp({super.key, required this.app, this.initial = '/'});
  final AppState app;
  final String initial;
  @override
  State<IngleisApp> createState() => _IngleisAppState();
}

class _IngleisAppState extends State<IngleisApp> {
  late GoRouter _router = buildRouter(widget.app, initial: widget.initial);

  @override
  void initState() {
    super.initState();
    uiLang.addListener(_reopen);
  }

  /// A new language reopens the same page from scratch, so the labels the API sends change too.
  void _reopen() {
    final old = _router;
    setState(() => _router = buildRouter(widget.app, initial: old.routeInformationProvider.value.uri.toString()));
    WidgetsBinding.instance.addPostFrameCallback((_) => old.dispose());
  }

  @override
  void dispose() {
    uiLang.removeListener(_reopen);
    _router.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AppScope(
    app: widget.app,
    child: MaterialApp.router(
      title: 'Ingleis',
      debugShowCheckedModeBanner: false,
      theme: buildTheme(),
      routerConfig: _router,
      builder: (_, child) => AnnotatedRegion(value: SystemUiOverlayStyle.light, child: child!),
    ),
  );
}

/// Loads the profile right after signing in or opening the app.
class _LoadProfile extends StatefulWidget {
  const _LoadProfile();
  @override
  State<_LoadProfile> createState() => _LoadProfileState();
}

class _LoadProfileState extends State<_LoadProfile> {
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _failed = false);
    try {
      await AppScope.read(context).loadProfile();
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) => Loading(error: _failed ? unreachable() : null, onRetry: _load);
}
