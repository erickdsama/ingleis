import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _email = TextEditingController(), _password = TextEditingController();

  /// People usually arrive with the account they already use on the web.
  bool _create = false, _busy = false;
  String? _error;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  String _message(ApiError e) => switch (e.code) {
    'bad_credentials' => t('Correo o contraseña incorrectos.', 'Wrong email or password.'),
    'email_taken' => t('Ya hay una cuenta con ese correo. Entra con ella.', 'There is already an account with that email. Sign in with it.'),
    'signups_closed' => t('Este servidor no acepta cuentas nuevas.', "This server doesn't take new accounts."),
    'http_422' => t('Revisa el correo; la contraseña necesita al menos 8 caracteres.', 'Check the email; the password needs at least 8 characters.'),
    'network' => unreachable(),
    _ => t('Algo falló (${e.code}).', 'Something failed (${e.code}).'),
  };

  Future<void> _go() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await AppScope.read(context).signIn(_email.text, _password.text, create: _create);
      TextInput.finishAutofillContext();
    } on ApiError catch (e) {
      if (mounted) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Screen(
    title: 'Ingleis',
    children: [
      Bubble(
        color: C.coral,
        radius: 30,
        padding: const EdgeInsets.all(20),
        child: Gap(gap: 10, [
          Mono(t('Tu compañero de inglés', 'Your English partner')),
          Display(t('Habla más inglés', 'Speak more English'), size: 52, header: true),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(child: Body(t('Te deja hablar, te corrige sin cortarte y aprende de tus errores.', 'It lets you talk, corrects you without cutting you off and learns from your mistakes.'))),
              const Mascot(size: 110, rotate: -8),
            ],
          ),
        ]),
      ),
      AutofillGroup(
        child: Gap(gap: 10, cross: CrossAxisAlignment.stretch, [
          Field(label: t('Correo', 'Email'), controller: _email, hint: t('tu@correo.com', 'you@email.com'), keyboard: TextInputType.emailAddress, autofill: const [AutofillHints.email]),
          Field(
            label: t('Contraseña', 'Password') + (_create ? t(' · 8 o más', ' · 8 or more') : ''),
            controller: _password,
            obscure: true,
            autofill: [_create ? AutofillHints.newPassword : AutofillHints.password],
            onSubmitted: (_) => _go(),
          ),
          if (_error != null) ErrorText(_error!),
          Cta(_busy ? t('Un momento…', 'One moment…') : (_create ? t('Crear cuenta', 'Create account') : t('Entrar', 'Sign in')), onTap: _busy ? null : _go),
        ]),
      ),
      const Spacer(),
      TextButton(
        onPressed: () => setState(() => _create = !_create),
        child: Mono(_create ? t('¿Ya tienes cuenta? Entra', 'Have an account? Sign in') : t('¿Primera vez aquí? Crea una cuenta', 'New here? Create an account'), caps: false, size: 13, color: C.white),
      ),
      TextButton(
        onPressed: () => context.go('/servidor'),
        child: Mono('${Uri.parse(AppScope.of(context).server).authority} · ${t('cambiar', 'change')}', caps: false, color: C.muted),
      ),
    ],
  );
}
