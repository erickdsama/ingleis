import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/models.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import 'mic_gate.dart';

/// No level question: the comfort answers give a starting point (the lowest of them) and the
/// diagnostic adjusts it.
String startLevel(List<String> comforts) {
  const from = {'freeze': 'A2', 'slow': 'B1', 'errors': 'B1', 'polish': 'B2'};
  final levels = comforts.map((c) => from[c] ?? 'B1').toList()..sort();
  return levels.firstOrNull ?? 'B1';
}

/// Three questions, then the microphone. The chips are examples, not the only jobs or goals the
/// app supports: every question takes your own words. With [editStep] it edits the profile.
class OnboardingScreen extends StatefulWidget {
  const OnboardingScreen({super.key, this.editStep});
  final int? editStep;
  @override
  State<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends State<OnboardingScreen> {
  late final UserProfile _p = AppScope.read(context).profile!;
  late final bool _editing = widget.editStep != null && _p.onboarded;
  late int _step = _editing ? widget.editStep!.clamp(0, 2) : 0;
  final _role = TextEditingController(), _detail = TextEditingController();
  final _roleFocus = FocusNode();
  late List<String> _goals = _p.goals, _comforts = _p.comforts;
  String? _roleChip;
  Options? _opts;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _role.text = _p.role ?? '';
    _detail.text = _p.goalDetail ?? '';
    _load();
  }

  @override
  void dispose() {
    _role.dispose();
    _detail.dispose();
    _roleFocus.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final o = Options(await AppScope.read(context).api.get('/v1/onboarding/options') as Json);
      if (!mounted) return;
      setState(() {
        _opts = o;
        if (_p.role != null) _roleChip = o.roles.where((r) => r.role == _p.role).firstOrNull?.id ?? 'other';
      });
    } on ApiError {
      if (mounted) setState(() => _error = unreachable());
    }
  }

  Future<void> _save(Json changes, int next) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await AppScope.read(context).patchProfile(changes);
      if (!mounted) return;
      if (_editing) {
        context.go('/perfil');
      } else if (next > 3) {
        context.go('/');
      } else {
        setState(() => _step = next);
      }
    } on ApiError catch (e) {
      if (mounted) setState(() => _error = t('No se guardó (${e.code}).', "It wasn't saved (${e.code})."));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _pickRole(String id) {
    final r = _opts!.roles.where((x) => x.id == id).firstOrNull;
    setState(() {
      _roleChip = id;
      _role.text = r?.role ?? '';
    });
    if (id == 'other') _roleFocus.requestFocus();
  }

  Widget _hero(String label, String title, Color color, Color mascot, Mood mood) => Bubble(
    color: color,
    radius: 30,
    minHeight: 180,
    padding: const EdgeInsets.all(20),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Expanded(child: Gap([Mono(label), Display(title, size: 42, header: true)])),
        Mascot(color: mascot, size: 92, rotate: -10, mood: mood),
      ],
    ),
  );

  Widget _next(Json Function()? changes, int next) => Cta(_editing ? t('Guardar', 'Save') : t('Seguir', 'Next'), height: _step == 0 ? 64 : 56, onTap: _busy || changes == null ? null : () => _save(changes(), next));

  Widget _withBack(Widget next) => Row(
    children: [
      Expanded(child: Cta(_editing ? t('Cancelar', 'Cancel') : t('Atrás', 'Back'), color: C.surface, icon: null, height: 56, onTap: () => _editing ? context.go('/perfil') : setState(() => _step--))),
      const SizedBox(width: 10),
      Expanded(child: next),
    ],
  );

  @override
  Widget build(BuildContext context) {
    if (_step == 3) return MicGate(onGranted: () => _save({'finish_onboarding': true}, 4), error: _error);
    final o = _opts;
    if (o == null) return Loading(error: _error, onRetry: _load);
    final other = Choice.of('other', t('Otra cosa…', 'Something else…'));
    final Widget footer;
    final List<Widget> body;
    switch (_step) {
      case 0:
        final chip = o.roles.where((r) => r.id == _roleChip).firstOrNull;
        final next = _next(
          _role.text.trim().length < 2
              ? null
              : () => {
                  'role': _role.text.trim(),
                  // News topics start from the profession; editable in the profile.
                  if (_p.interests.isEmpty && (chip?.interests.isNotEmpty ?? false)) 'interests': chip!.interests,
                },
          1,
        );
        footer = _editing ? _withBack(next) : next;
        body = [
          _hero(t('Sobre ti', 'About you'), t('¿A qué te dedicas?', 'What do you do?'), C.coral, C.aqua, Mood.oh),
          Body(t('Son ejemplos. Elige uno o escríbelo con tus palabras.', 'These are examples. Pick one or write it in your own words.'), size: 14, color: C.muted),
          Chips(options: [...o.roles, other], value: [?_roleChip], onChanged: (v) => _pickRole(v.first)),
          Field(
            label: _roleChip == 'other' ? t('Tu puesto', 'Your job') : t('Con tus palabras (opcional)', 'In your own words (optional)'),
            controller: _role,
            focus: _roleFocus,
            hint: 'backend developer, ER nurse, chef…',
            onChanged: (_) => setState(() {}),
          ),
        ];
      case 1:
        final custom = _goals.contains('other');
        footer = _withBack(_next(_goals.isEmpty || (custom && _detail.text.trim().length < 3) ? null : () => {'goals': _goals, 'goal_detail': custom ? _detail.text.trim() : null}, 2));
        body = [
          _hero(t('Tu meta', 'Your goal'), t('¿Para qué necesitas inglés?', 'What do you need English for?'), C.periwinkle, C.aqua, Mood.smile),
          Body(t('Elige todas las que quieras. Tus prácticas salen de aquí.', 'Pick as many as you like. Your practice comes from this.'), size: 14, color: C.muted),
          Chips(options: [...o.goals.where((g) => g.id != 'other'), other], value: _goals, multi: true, onChanged: (v) => setState(() => _goals = v)),
          if (custom) Field(label: t('Cuéntame', 'Tell me'), controller: _detail, hint: 'Run the daily standup with my US team', onChanged: (_) => setState(() {})),
        ];
      default:
        footer = _withBack(_next(_comforts.isEmpty ? null : () => {'comforts': _comforts, if (_p.levelDeclared == null) 'level_declared': startLevel(_comforts)}, 3));
        body = [
          _hero(t('Cómo se siente', 'How it feels'), t('¿Cómo te sientes hablando inglés?', 'How do you feel speaking English?'), C.mustard, C.coral, Mood.oh),
          Body(t('Elige todas las que te pasen. Con esto tu compañero sabe cuánta paciencia tenerte.', 'Pick all that apply. This tells your partner how patient to be.'), size: 14, color: C.muted),
          Answers(options: o.comfort, value: _comforts, onChanged: (v) => setState(() => _comforts = v)),
        ];
    }
    return Screen(footer: footer, children: [if (!_editing) StepBar(_step + 1, 3), ...body, if (_error != null) ErrorText(_error!)]);
  }
}
