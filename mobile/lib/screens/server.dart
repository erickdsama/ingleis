import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/server_url.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

/// Ingleis is self-hosted: the first question is where your server is.
class ServerScreen extends StatefulWidget {
  const ServerScreen({super.key});
  @override
  State<ServerScreen> createState() => _ServerScreenState();
}

class _ServerScreenState extends State<ServerScreen> {
  late final _url = TextEditingController(text: AppScope.read(context).server);
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _url.dispose();
    super.dispose();
  }

  Future<void> _go() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    String? error;
    try {
      await AppScope.read(context).setServer(_url.text);
      if (mounted) context.go('/entrar');
    } on ServerUrlError catch (e) {
      error = e.code == 'needs_https'
          ? t('Fuera de tu red usa https://. Con http tu contraseña viajaría sin cifrar.', 'Outside your network use https://. With http your password would travel unencrypted.')
          : t('Esa dirección no se ve bien. Ejemplo: 192.168.1.20:8088', "That address doesn't look right. Example: 192.168.1.20:8088");
    } on ApiError catch (e) {
      error = e.status == 0
          ? t('Nadie contestó ahí. Revisa que Ingleis esté corriendo y que el teléfono esté en la misma red.', 'Nobody answered there. Check that Ingleis is running and the phone is on the same network.')
          : t('Ahí contesta otra cosa, no Ingleis.', "Something else answers there, not Ingleis.");
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = error;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => Screen(
    title: 'Ingleis',
    footer: Cta(_busy ? t('Buscando…', 'Looking…') : t('Conectar', 'Connect'), onTap: _busy ? null : _go),
    children: [
      Bubble(
        color: C.periwinkle,
        radius: 30,
        padding: const EdgeInsets.all(20),
        child: Gap([
          Mono(t('Tu servidor', 'Your server')),
          Display(t('¿Dónde vive tu Ingleis?', 'Where does your Ingleis live?'), size: 44, header: true),
          const Align(alignment: Alignment.centerRight, child: Mascot(size: 110, rotate: -8, mood: Mood.oh)),
        ]),
      ),
      Field(label: t('Dirección', 'Address'), controller: _url, hint: '192.168.1.20:8088', keyboard: TextInputType.url, onSubmitted: (_) => _go()),
      if (_error != null) ErrorText(_error!),
      Bubble(
        dashed: true,
        child: Body(
          t(
            'Es la misma dirección que abres en el navegador. En tu casa, la IP de tu computadora con el puerto 8088. ¿Aún no lo tienes? Se instala con un comando: github.com/erickdsama/ingleis',
            "It's the same address you open in the browser. At home, your computer's IP with port 8088. Don't have it yet? It installs with one command: github.com/erickdsama/ingleis",
          ),
          size: 13,
          color: C.muted,
        ),
      ),
    ],
  );
}
