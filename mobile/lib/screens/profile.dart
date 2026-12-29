import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/models.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

/// Everything the app was told, visible and editable. It changes the next sessions.
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});
  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  static const _minutes = [10, 15, 20, 30, 45];
  Options? _opts;
  Usage? _usage;
  String _email = '';
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    final api = AppScope.read(context).api;
    try {
      final r = await Future.wait([api.get('/v1/onboarding/options'), api.get('/v1/me'), api.get('/v1/usage')]);
      if (!mounted) return;
      setState(() {
        _opts = Options(r[0] as Json);
        _email = (r[1] as Map)['email'] as String;
        _usage = Usage(r[2] as Json);
      });
    } on ApiError {
      if (mounted) setState(() => _error = unreachable());
    }
  }

  Future<void> _patch(Json changes) async {
    setState(() => _error = null);
    try {
      await AppScope.read(context).patchProfile(changes);
    } on ApiError {
      if (mounted) setState(() => _error = t('No se guardó. Intenta otra vez.', "It wasn't saved. Try again."));
    }
  }

  Future<void> _delete() async {
    final app = AppScope.read(context);
    final sure = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        backgroundColor: C.surface,
        title: Display(t('¿Borrar tu cuenta?', 'Delete your account?'), size: 28),
        content: Body(t('Se borra todo tu historial en este servidor. No se puede deshacer.', "All your history on this server is deleted. This can't be undone.")),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d, false), child: Body(t('Cancelar', 'Cancel'), color: C.white)),
          TextButton(onPressed: () => Navigator.pop(d, true), child: Body(t('Borrar todo', 'Delete everything'), color: C.coral)),
        ],
      ),
    );
    if (sure != true) return;
    try {
      await app.api.delete('/v1/me');
      await app.signOut();
    } on ApiError {
      if (mounted) setState(() => _error = t('No se borró. Intenta otra vez.', "It wasn't deleted. Try again."));
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final p = app.profile, o = _opts;
    if (o == null || p == null) return Loading(tab: -1, error: _error, onRetry: _load);
    String labels(List<String> ids, List<Choice> from) {
      final found = [for (final id in ids) id == 'other' ? p.goalDetail : from.where((x) => x.id == id).firstOrNull?.label].nonNulls;
      return found.isEmpty ? t('Sin elegir', 'Not chosen') : found.join(' · ');
    }

    void edit(int step) => context.go('/onboarding?paso=$step');
    Widget tile(Color color, String label, String value, VoidCallback onTap) => Bubble(
      color: color,
      minHeight: 112,
      onTap: onTap,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Mono(label), const SizedBox(height: 8), Display(value, size: value.length > 14 ? 20 : 32)]),
    );
    Widget row(String label, String value, VoidCallback? onTap, {Color color = C.white, Color valueColor = C.muted}) => Tap(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 14),
        child: Row(children: [Body(label, color: color), const SizedBox(width: 12), Expanded(child: Mono(value, caps: false, color: valueColor, align: TextAlign.right, maxLines: 1))]),
      ),
    );
    final u = _usage!;
    return Screen(
      tab: -1,
      title: t('Tú', 'You'),
      children: [
        Bubble(
          color: C.coral,
          padding: const EdgeInsets.all(20),
          onTap: () => edit(0),
          child: Row(
            children: [
              const Mascot(color: C.mustard, size: 80, rotate: -6),
              const SizedBox(width: 14),
              Expanded(child: Gap(gap: 4, [Mono('${t('Nivel', 'Level')} ${p.level ?? '?'}'), Display(_email.split('@').first, size: 28, maxLines: 1), Body(p.role ?? '', size: 14)])),
            ],
          ),
        ),
        Bubble(color: C.periwinkle, onTap: () => edit(1), child: Gap(gap: 6, [Mono(t('Tus metas · toca para cambiarlas', 'Your goals · tap to change')), Display(labels(p.goals, o.goals))])),
        Bubble(
          child: Gap(gap: 10, [
            Mono(t('Tus temas de noticias', 'Your news topics'), color: C.muted),
            Chips(options: o.interests, value: p.interests, multi: true, small: true, onChanged: (v) => v.isEmpty ? null : _patch({'interests': v})),
          ]),
        ),
        Pair(
          tile(C.mustard, t('Sesión diaria · toca', 'Daily session · tap'), '${p.dailyMinutes} min', () => _patch({'daily_minutes': _minutes[(_minutes.indexOf(p.dailyMinutes) + 1) % _minutes.length]})),
          tile(C.white, t('Por semana · toca', 'Per week · tap'), t('${p.sessionsPerWeek} días', '${p.sessionsPerWeek} days'), () => _patch({'sessions_per_week': p.sessionsPerWeek >= 6 ? 3 : p.sessionsPerWeek + 1})),
        ),
        tile(C.aqua, t('Cómo te sientes', 'How you feel'), labels(p.comforts, o.comfort), () => edit(2)),
        Bubble(
          child: Gap(gap: 10, [
            Mono(t('Idioma de la app', 'App language'), color: C.muted),
            Chips(
              options: [Choice.of('auto', t('Según mi nivel', 'By my level')), Choice.of('es', 'Español'), Choice.of('en', 'English')],
              value: [p.uiLanguageMode],
              small: true,
              onChanged: (v) => _patch({'ui_language_mode': v.first}),
            ),
          ]),
        ),
        Bubble(
          child: Gap(gap: 10, cross: CrossAxisAlignment.stretch, [
            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Mono(t('Gastos de este mes', 'Spending this month'), color: C.muted), if (u.cheap) Tag(t('Modo ahorro', 'Saving mode'), dot: C.mustard)]),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [Display('\$${u.month.toStringAsFixed(2)}', size: 30), if (u.budget > 0) Mono('${t('de', 'of')} \$${u.budget.toStringAsFixed(0)}', color: C.muted)],
            ),
            if (u.budget > 0) Bar(u.month / u.budget, color: u.cheap ? C.mustard : C.aqua),
          ]),
        ),
        if (_error != null) ErrorText(_error!),
        Bubble(
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 4),
          child: Gap(gap: 0, cross: CrossAxisAlignment.stretch, [
            row(t('Correo', 'Email'), _email, null),
            row(t('Tus llaves de API', 'Your API keys'), t('Ver →', 'See →'), () => context.go('/perfil/llaves'), valueColor: C.aqua),
            row(t('Servidor', 'Server'), '${Uri.parse(app.server).authority} · ${t('cambiar', 'change')}', app.forgetServer),
            row(t('Licencias', 'Licenses'), '→', () => showLicensePage(context: context, applicationName: 'Ingleis')),
            row(t('Salir', 'Sign out'), '→', app.signOut),
            row(t('Borrar mi cuenta', 'Delete my account'), '×', _delete, color: C.coral),
          ]),
        ),
      ],
    );
  }
}
