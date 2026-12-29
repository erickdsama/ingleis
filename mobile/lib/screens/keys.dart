import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/models.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

/// Each learner brings their own API keys. They are saved encrypted on the server and never stay
/// on the phone: the server only returns the last 4 characters.
class KeysScreen extends StatefulWidget {
  const KeysScreen({super.key});
  @override
  State<KeysScreen> createState() => _KeysScreenState();
}

class _KeysScreenState extends State<KeysScreen> {
  final _value = TextEditingController();
  Setup? _setup;
  String? _open, _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _run((api) => api.get('/v1/setup'));
  }

  @override
  void dispose() {
    _value.dispose();
    super.dispose();
  }

  /// Every call here answers with the updated setup.
  Future<void> _run(Future<dynamic> Function(Api api) call) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = Setup(await call(AppScope.read(context).api) as Json);
      if (!mounted) return;
      setState(() {
        _setup = r;
        _open = null;
        _value.clear();
      });
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(
        () => _error = switch (e.code) {
          'key_rejected' => t('El proveedor dijo que esa llave no sirve. Revisa que la copiaste completa.', "The provider says that key doesn't work. Check you copied all of it."),
          'key_invalid' => t('Las llaves no llevan espacios.', 'Keys have no spaces.'),
          'network' => unreachable(),
          _ => t('No se guardó. Intenta otra vez.', "It wasn't saved. Try again."),
        },
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Tag _status(ApiKey k) => switch (k.source) {
    'own' => Tag('${t('Tuya', 'Yours')} · ····${k.last4 ?? ''}', dot: C.aqua),
    'server' => Tag(t('Del servidor', "Server's"), dot: C.periwinkle),
    _ when k.broken => Tag(t('Vuelve a ponerla', 'Add it again'), dot: C.coral),
    _ => Tag(k.id == 'gemini' || _setup!.freeMode ? t('Opcional', 'Optional') : t('Falta', 'Missing'), dot: C.coral),
  };

  @override
  Widget build(BuildContext context) {
    final s = _setup;
    if (s == null) return Loading(tab: -1, error: _error, onRetry: () => _run((api) => api.get('/v1/setup')));
    return Screen(
      tab: -1,
      title: t('Tus llaves', 'Your keys'),
      children: [
        for (final k in s.keys)
          Bubble(
            child: Gap(gap: 10, cross: CrossAxisAlignment.stretch, [
              Row(children: [Expanded(child: Display(k.name)), _status(k)]),
              Body(k.use, size: 14, color: C.muted),
              if (_open != k.id)
                Tap(
                  onTap: _busy
                      ? null
                      : () => setState(() {
                          _open = k.id;
                          _error = null;
                          _value.clear();
                        }),
                  child: Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Mono(k.source == 'own' ? t('Cambiar →', 'Change →') : t('Poner la mía →', 'Add mine →'), color: C.aqua)),
                )
              else ...[
                Field(label: '${t('Pega tu llave · empieza con', 'Paste your key · starts with')} ${k.hint}', controller: _value, hint: '${k.hint}…', obscure: true, color: C.bg, onChanged: (_) => setState(() {})),
                if (_error != null) ErrorText(_error!),
                Cta(_busy ? t('Revisando…', 'Checking…') : t('Guardar', 'Save'), icon: Ico.check, height: 56, onTap: _busy || _value.text.trim().length < 10 ? null : () => _run((api) => api.put('/v1/keys/${k.id}', {'key': _value.text.trim()}))),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Tap(onTap: () => launchUrl(Uri.parse(k.url), mode: LaunchMode.externalApplication), child: Mono(t('Sacar una llave →', 'Get a key →'), color: C.aqua)),
                    if (k.source == 'own') Tap(onTap: _busy ? null : () => _run((api) => api.delete('/v1/keys/${k.id}')), child: Mono(t('Quitar ×', 'Remove ×'), color: C.coral)),
                  ],
                ),
              ],
            ]),
          ),
        Body(t('Antes de guardar, el servidor le pregunta al proveedor si la llave funciona. Solo se usa para tus sesiones.', "Before saving, the server asks the provider whether the key works. It's only used for your sessions."), size: 13, color: C.muted),
      ],
    );
  }
}
