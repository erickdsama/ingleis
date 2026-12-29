import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'i18n.dart';

class ApiError implements Exception {
  const ApiError(this.status, this.code, [this.detail = '']);

  /// 0 when the server could not be reached.
  final int status;
  final String code;

  /// The server's own message, already in the learner's language, when it sent one.
  final String detail;

  @override
  String toString() => 'ApiError($status, $code)';
}

/// HTTP client for one Ingleis server.
class Api {
  Api(this.base, {this.token, this.onUnauthorized, http.Client? client}) : _http = client ?? http.Client();

  final Uri base;
  String? token;
  void Function()? onUnauthorized;
  final http.Client _http;

  Future<dynamic> get(String path) => _send('GET', path);
  Future<dynamic> post(String path, [Object? json]) => _send('POST', path, json: json ?? const {});
  Future<dynamic> patch(String path, Object json) => _send('PATCH', path, json: json);
  Future<dynamic> put(String path, Object json) => _send('PUT', path, json: json);
  Future<dynamic> delete(String path) => _send('DELETE', path);
  Future<dynamic> upload(String method, String path, List<int> bytes, String mime) => _send(method, path, bytes: bytes, mime: mime);

  Future<List<int>> download(String path) async => (await _raw('GET', path)).bodyBytes;

  Future<dynamic> _send(String method, String path, {Object? json, List<int>? bytes, String? mime}) async {
    final r = await _raw(method, path, json: json, bytes: bytes, mime: mime);
    if (r.statusCode == 204 || r.bodyBytes.isEmpty) return null;
    try {
      return jsonDecode(utf8.decode(r.bodyBytes));
    } on FormatException {
      throw ApiError(r.statusCode, 'not_ingleis'); // A captive portal or another site answered.
    }
  }

  Future<http.Response> _raw(String method, String path, {Object? json, List<int>? bytes, String? mime}) async {
    final req = http.Request(method, base.resolve(path));
    final sent = token;
    req.headers['X-UI-Lang'] = uiLang.value;
    if (sent != null) req.headers['Authorization'] = 'Bearer $sent';
    if (json != null) {
      req.headers['Content-Type'] = 'application/json';
      req.body = jsonEncode(json);
    } else if (bytes != null) {
      req.headers['Content-Type'] = mime!;
      req.bodyBytes = bytes;
    }
    final http.Response r;
    try {
      r = await http.Response.fromStream(await _http.send(req)).timeout(const Duration(seconds: 70));
    } catch (_) {
      throw const ApiError(0, 'network');
    }
    if (r.statusCode < 400) return r;
    if (r.statusCode == 401 && sent != null && sent == token && !path.startsWith('/v1/auth/')) onUnauthorized?.call();
    var code = 'http_${r.statusCode}', detail = '';
    try {
      final d = (jsonDecode(utf8.decode(r.bodyBytes)) as Map)['detail'];
      if (d is Map) {
        code = d['code'] as String? ?? code;
        detail = d['message'] as String? ?? '';
      }
    } catch (_) {
      // Not JSON: keep the status code.
    }
    throw ApiError(r.statusCode, code, detail);
  }

  void close() => _http.close();
}
