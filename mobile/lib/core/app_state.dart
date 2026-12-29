import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'api.dart';
import 'i18n.dart';
import 'models.dart';
import 'server_url.dart';
import 'store.dart';

/// Which server, who is signed in, and their profile. The router listens to it.
class AppState extends ChangeNotifier {
  AppState(this._store, {this.httpClient});

  /// Builds for one known server can skip the question: --dart-define=INGLEIS_SERVER=https://…
  static const _defaultServer = String.fromEnvironment('INGLEIS_SERVER');

  final Store _store;
  final http.Client? httpClient;

  Api? _api;
  UserProfile? profile;
  late final String clientId;

  Api get api => _api!;
  bool get hasServer => _api != null;
  bool get signedIn => _api?.token != null;
  String get server => _api == null ? '' : _api!.base.toString();

  Future<void> load() async {
    uiLang.value = await _store.read('lang') == 'en' ? 'en' : 'es';
    var id = await _store.read('client');
    if (id == null) {
      final r = Random.secure();
      id = 'app-${List.generate(16, (_) => r.nextInt(16).toRadixString(16)).join()}';
      await _store.write('client', id);
    }
    clientId = id;
    final saved = await _store.read('server') ?? _defaultServer;
    if (saved.isEmpty) return;
    try {
      _connect(parseServerUrl(saved), await _store.read('token'));
    } on ServerUrlError {
      // Ask again.
    }
  }

  Api _open(Uri base, String? token) => Api(base, token: token, client: httpClient);

  void _connect(Uri base, String? token) {
    _api = _open(base, token)..onUnauthorized = signOut;
  }

  /// Checks that an Ingleis API answers there before saving it.
  Future<void> setServer(String input) async {
    final base = parseServerUrl(input);
    final health = await _open(base, null).get('/v1/health');
    if (health is! Map || health['status'] != 'ok') throw const ApiError(200, 'not_ingleis');
    await _store.write('server', base.toString());
    await _store.write('token', null);
    profile = null;
    _connect(base, null);
    notifyListeners();
  }

  Future<void> signIn(String email, String password, {required bool create}) async {
    final r = await api.post('/v1/auth/${create ? 'signup' : 'login'}', {'email': email.trim(), 'password': password});
    final token = (r as Map)['access_token'] as String;
    await _store.write('token', token);
    api.token = token;
    notifyListeners();
  }

  Future<void> loadProfile() async => setProfile(UserProfile(await api.get('/v1/profile') as Json));

  /// The evaluator may have measured a new level since the last look.
  Future<void> refreshProfile() async {
    try {
      final before = profile;
      final p = UserProfile(await api.get('/v1/profile') as Json);
      if (jsonEncode(before?.j) == jsonEncode(p.j)) return;
      if (signedIn) setProfile(p);
    } on ApiError {
      // Keep the one we have.
    }
  }

  Future<void> patchProfile(Json changes) async => setProfile(UserProfile(await api.patch('/v1/profile', changes) as Json));

  void setProfile(UserProfile p) {
    profile = p;
    if (uiLang.value != p.uiLanguage) {
      uiLang.value = p.uiLanguage;
      _store.write('lang', p.uiLanguage);
    }
    notifyListeners();
  }

  Future<void> signOut() async {
    if (!signedIn) return;
    api.token = null;
    profile = null;
    notifyListeners();
    await _store.write('token', null);
  }

  Future<void> forgetServer() async {
    await signOut();
    _api = null;
    notifyListeners();
    await _store.write('server', null);
  }

  Future<PracticeSession> createSession(String mode, int minutes, Json plan) async =>
      PracticeSession(await api.post('/v1/sessions', {'mode': mode, 'planned_minutes': minutes, 'plan': plan}) as Json);
}
