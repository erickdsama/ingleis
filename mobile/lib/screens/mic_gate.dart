import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart' show openAppSettings;

import '../core/i18n.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import '../voice/mic.dart';

/// Asked once, before the first talk: the whole app is voice.
class MicGate extends StatefulWidget {
  const MicGate({super.key, required this.onGranted, this.error});
  final VoidCallback onGranted;
  final String? error;
  @override
  State<MicGate> createState() => _MicGateState();
}

class _MicGateState extends State<MicGate> {
  bool _denied = false;

  Future<void> _ask() async {
    final ok = await askForMic();
    if (!mounted) return;
    if (ok) return widget.onGranted();
    setState(() => _denied = true);
  }

  @override
  Widget build(BuildContext context) => Screen(
    footer: Gap(gap: 10, cross: CrossAxisAlignment.stretch, [
      Cta(_denied ? t('Ya lo permití', 'I allowed it') : t('Permitir micrófono', 'Allow microphone'), color: C.coral, icon: Ico.mic, onTap: _ask),
      if (_denied) Cta(t('Abrir ajustes', 'Open settings'), color: C.surface, icon: null, onTap: openAppSettings),
    ]),
    children: [
      Mono(t('Antes de hablar', 'Before you talk'), color: C.muted),
      Expanded(
        child: Bubble(
          color: C.coral,
          radius: 30,
          minHeight: 300,
          padding: const EdgeInsets.fromLTRB(22, 24, 6, 6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Display(_denied ? t('No te escucho', "I can't hear you") : t('¿Me escuchas?', 'Can you hear me?'), size: 54, header: true),
              const SizedBox(height: 12),
              Padding(
                padding: const EdgeInsets.only(right: 24),
                child: Body(
                  _denied
                      ? t('El micrófono está bloqueado para Ingleis. Actívalo en los ajustes del teléfono y vuelve.', 'The microphone is blocked for Ingleis. Turn it on in the phone settings and come back.')
                      : t('Aquí todo es de voz, así que necesito tu micrófono. Tu audio solo se usa para darte retroalimentación.', 'Everything here is voice, so I need your microphone. Your audio is only used to give you feedback.'),
                ),
              ),
              const Spacer(),
              Align(alignment: Alignment.bottomRight, child: Mascot(size: 170, rotate: -8, mood: _denied ? Mood.oh : Mood.smile)),
            ],
          ),
        ),
      ),
      if (widget.error != null) ErrorText(widget.error!),
      Bubble(child: Body(t('Con audífonos funciona mejor.', 'Works best with headphones.'), size: 14)),
    ],
  );
}
