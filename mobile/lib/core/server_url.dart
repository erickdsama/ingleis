/// Turns what someone types ("192.168.1.20:8088", "ingleis.example.com") into a base address.
///
/// Every install of Ingleis is self-hosted, so the app asks where yours lives. Plain http is only
/// accepted for machines on your own network: anywhere else it would send the password in the clear.
class ServerUrlError implements Exception {
  const ServerUrlError(this.code);

  /// `invalid` or `needs_https`.
  final String code;
}

Uri parseServerUrl(String input) {
  var text = input.trim();
  if (text.isEmpty || text.contains(RegExp(r'\s'))) throw const ServerUrlError('invalid');
  final typedScheme = RegExp(r'^[a-zA-Z][a-zA-Z0-9+.-]*://').hasMatch(text);
  if (!typedScheme) text = 'https://$text';
  var uri = Uri.tryParse(text);
  if (uri == null || uri.host.isEmpty || uri.userInfo.isNotEmpty || !{'http', 'https'}.contains(uri.scheme)) {
    throw const ServerUrlError('invalid');
  }
  if (!typedScheme && isLocalHost(uri.host)) uri = uri.replace(scheme: 'http', port: uri.hasPort ? uri.port : 80);
  if (uri.scheme == 'http' && !isLocalHost(uri.host)) throw const ServerUrlError('needs_https');
  return Uri(scheme: uri.scheme, host: uri.host, port: uri.hasPort ? uri.port : null);
}

/// Loopback, private ranges, the 100.64/10 range Tailscale uses, and `.local` / single-word names.
bool isLocalHost(String host) {
  final h = host.toLowerCase();
  if (h == 'localhost' || h == '::1' || h.endsWith('.local')) return true;
  final parts = h.split('.');
  if (parts.length == 1) return !h.contains(':');
  final n = parts.map(int.tryParse).toList();
  if (n.length != 4 || n.any((x) => x == null || x < 0 || x > 255)) return false;
  final a = n[0]!, b = n[1]!;
  return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b < 32) || (a == 169 && b == 254) || (a == 100 && b >= 64 && b < 128);
}
