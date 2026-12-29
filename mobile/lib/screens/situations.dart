import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/models.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

/// Work situations to role-play, worded for your job, or one you describe.
class SituationsScreen extends StatefulWidget {
  const SituationsScreen({super.key});
  @override
  State<SituationsScreen> createState() => _SituationsScreenState();
}

class _SituationsScreenState extends State<SituationsScreen> {
  final _custom = TextEditingController();
  Situations? _data;
  String? _busy, _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _custom.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final r = Situations(await AppScope.read(context).api.get('/v1/situations') as Json);
      if (mounted) setState(() => _data = r);
    } on ApiError {
      if (mounted) setState(() => _error = unreachable());
    }
  }

  Future<void> _go(String key, Json plan, int minutes) async {
    if (_busy != null) return;
    setState(() {
      _busy = key;
      _error = null;
    });
    try {
      final s = await AppScope.read(context).createSession('situation', minutes, plan);
      if (mounted) context.go('/sesion/${s.id}');
    } on ApiError {
      if (mounted) {
        setState(() {
          _busy = null;
          _error = unreachable();
        });
      }
    }
  }

  Widget _row(Situation s, Color color) => Bubble(
    color: color,
    radius: 22,
    padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
    onTap: () => _go(s.id, {'situation': s.id}, s.minutes),
    child: Row(
      children: [
        Expanded(child: Gap(gap: 3, [Display(s.title), Body(_busy == s.id ? t('Preparando…', 'Getting ready…') : s.who, size: 13)])),
        const SizedBox(width: 10),
        Mono('${s.minutes} min', caps: false),
      ],
    ),
  );

  List<Widget> _group(String label, List<Situation> items, List<Color> colors) => items.isEmpty ? [] : [Mono(label, color: C.muted), for (final (i, s) in items.indexed) _row(s, colors[i % colors.length])];

  @override
  Widget build(BuildContext context) {
    final d = _data;
    if (d == null) return Loading(tab: 1, error: _error, onRetry: _load);
    final ready = _custom.text.trim().length >= 8 && _busy == null;
    void custom() => _go('custom', {'custom': _custom.text.trim()}, 15);
    return Screen(
      tab: 1,
      title: t('En el trabajo', 'At work'),
      children: [
        if (d.role.isNotEmpty) Body('${t('Pensadas para tu trabajo', 'Made for your job')}: ${d.role}.', size: 14, color: C.muted),
        if (_error != null) ErrorText(_error!),
        ..._group(t('Escritas para ti', 'Written for you'), d.personal, const [C.white]),
        ..._group(t('Guardadas', 'Saved'), d.saved, const [C.white]),
        ..._group(t('Clásicas', 'Classics'), d.classics, const [C.aqua, C.coral, C.mustard, C.periwinkle]),
        ..._group(t('De la comunidad', 'From the community'), d.community, const [C.surface]),
        Field(label: t('O describe la tuya, en español o inglés', 'Or describe your own, in English or Spanish'), controller: _custom, hint: t('Pedirle a mi jefe un aumento…', 'Ask my boss for a raise…'), onChanged: (_) => setState(() {}), onSubmitted: ready ? (_) => custom() : null),
        if (_custom.text.isNotEmpty) Cta(_busy == 'custom' ? t('Preparando…', 'Getting ready…') : t('Practicarla', 'Practice it'), height: 56, onTap: ready ? custom : null),
      ],
    );
  }
}
