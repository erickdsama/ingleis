import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Small key-value storage for the session token, the server address and the language.
abstract class Store {
  Future<String?> read(String key);
  Future<void> write(String key, String? value);
}

/// Keychain on iOS, Keystore-backed storage on Android.
class SecureStore implements Store {
  final _s = const FlutterSecureStorage();

  @override
  Future<String?> read(String key) async {
    try {
      return await _s.read(key: key);
    } catch (_) {
      return null; // Unreadable after a restore to another phone: start signed out.
    }
  }

  @override
  Future<void> write(String key, String? value) => value == null ? _s.delete(key: key) : _s.write(key: key, value: value);
}

class MemoryStore implements Store {
  MemoryStore([Map<String, String>? initial]) : data = {...?initial};
  final Map<String, String> data;

  @override
  Future<String?> read(String key) async => data[key];

  @override
  Future<void> write(String key, String? value) async => value == null ? data.remove(key) : data[key] = value;
}
