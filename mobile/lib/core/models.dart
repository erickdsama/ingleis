/// Typed views over the API's JSON. They mirror `web/src/api/client.ts`; only the fields the app
/// reads are here.
typedef Json = Map<String, dynamic>;

List<Json> _list(Object? v) => (v as List? ?? const []).cast<Json>();
List<String> _strings(Object? v) => (v as List? ?? const []).cast<String>();
int _int(Object? v) => (v as num?)?.round() ?? 0;

extension type Choice(Json j) {
  Choice.of(String id, String label, {String? hint}) : j = {'id': id, 'label': label, 'hint': hint};
  String get id => j['id'] as String;
  String get label => j['label'] as String;
  String? get hint => j['hint'] as String?;
  String? get role => j['role'] as String?;
  List<String> get interests => _strings(j['interests']);
}

extension type Options(Json j) {
  List<Choice> get roles => _list(j['roles']).map(Choice.new).toList();
  List<Choice> get goals => _list(j['goals']).map(Choice.new).toList();
  List<Choice> get comfort => _list(j['comfort']).map(Choice.new).toList();
  List<Choice> get interests => _list(j['interests']).map(Choice.new).toList();
}

extension type UserProfile(Json j) {
  String? get role => j['role'] as String?;
  List<String> get goals => _strings(j['goals']);
  String? get goalDetail => j['goal_detail'] as String?;
  List<String> get comforts => _strings(j['comforts']);
  List<String> get interests => _strings(j['interests']);
  String? get levelDeclared => j['level_declared'] as String?;
  String? get measuredLevel => j['measured_level'] as String?;
  String? get level => measuredLevel ?? levelDeclared;
  String get uiLanguage => j['ui_language'] as String? ?? 'es';
  String get uiLanguageMode => j['ui_language_mode'] as String? ?? 'auto';
  int get dailyMinutes => _int(j['daily_minutes']);
  int get sessionsPerWeek => _int(j['sessions_per_week']);
  bool get onboarded => j['onboarded'] == true;
}

extension type Today(Json j) {
  String get mode => j['mode'] as String;
  int get minutes => _int(j['minutes']);
  String get title => j['title'] as String? ?? '';
  String get detail => j['detail'] as String? ?? '';
  int get reviews => _int(j['reviews']);
  Json get plan => (j['plan'] as Map?)?.cast<String, dynamic>() ?? {};
}

extension type PracticeSession(Json j) {
  static const _done = {'finished', 'evaluating', 'evaluated', 'failed'};
  String get id => j['id'] as String;
  String get mode => j['mode'] as String;
  String get status => j['status'] as String;
  int get plannedMinutes => _int(j['planned_minutes']);
  Json get plan => (j['plan'] as Map?)?.cast<String, dynamic>() ?? {};
  String? get title => plan['title'] as String?;
  int get activeMs => _int(j['active_ms']);
  int get userMs => _int(j['user_speech_ms']);
  int get tutorMs => _int(j['tutor_speech_ms']);
  DateTime get when => DateTime.parse((j['started_at'] ?? j['created_at']) as String).toLocal();
  bool get isDone => _done.contains(status);

  /// Share of the talking time that was yours, 0-100, or null when nothing was measured.
  int? get talkShare => userMs + tutorMs == 0 ? null : (userMs * 100 / (userMs + tutorMs)).round();
}

extension type VoiceCredential(Json j) {
  String get provider => j['provider'] as String? ?? '';
  String get transport => j['transport'] as String? ?? '';
  String get token => j['token'] as String? ?? '';
  String get connectUrl => j['connect_url'] as String? ?? '';
  List<String> get script => _strings((j['extra'] as Map?)?['script']);
}

extension type ReviewItem(Json j) {
  String get id => j['id'] as String;
  String? get skillName => j['skill_name'] as String?;
  String get category => j['category'] as String? ?? '';
  String get said => j['said'] as String? ?? '';
  String get better => j['better'] as String? ?? '';
  String get why => j['why'] as String? ?? '';
  int get step => _int(j['step']);
  bool get hasAudio => j['has_audio'] == true;
}

extension type ReviewDeck(Json j) {
  int get active => _int(j['active']);
  int get mastered => _int(j['mastered']);
  List<ReviewItem> get items => _list(j['items']).map(ReviewItem.new).toList();
}

extension type SayWord(Json j) {
  String get w => j['w'] as String;
  bool get hit => j['hit'] == true;
  bool get fix => j['fix'] == true;
}

extension type SayResult(Json j) {
  String get heard => j['heard'] as String? ?? '';
  bool get ok => j['ok'] == true;
  List<SayWord> get words => _list(j['words']).map(SayWord.new).toList();
}

extension type Delivery(Json j) {
  int get speakingMs => _int(j['speaking_ms']);
  int get wpm => _int(j['wpm']);
  num get fillerPerMin => j['filler_per_min'] as num? ?? 0;
  int get longPauses => (j['long_pauses'] as List? ?? const []).length;
}

extension type EvaluationContent(Json j) {
  String get summary => j['summary_es'] as String? ?? '';
  String get level => j['level_estimate'] as String? ?? '';
  String get strength => (j['strength'] as Map?)?['note_es'] as String? ?? '';
  List<String> get nextSteps => _strings(j['next_steps_es']);
}

extension type Turn(Json j) {
  bool get isLearner => j['speaker'] == 'learner';
  String get text => j['text'] as String? ?? '';
}

extension type Evaluation(Json j) {
  String get status => j['status'] as String;
  bool get insufficient => j['insufficient'] == true;
  String? get error => j['error'] as String?;
  EvaluationContent? get content => j['content'] == null ? null : EvaluationContent(j['content'] as Json);
  Delivery? get delivery => j['delivery'] == null ? null : Delivery(j['delivery'] as Json);
  double? get accuracy => ((j['caf'] as Map?)?['accuracy'] as num?)?.toDouble();
  List<Turn> get turns => _list(j['turns']).map(Turn.new).toList();
  List<ReviewItem> get corrections => _list(j['corrections']).map(ReviewItem.new).toList();
}

extension type Skill(Json j) {
  String get key => j['key'] as String;
  String get kind => j['kind'] as String? ?? '';
  String get name => j['name'] as String;
  String get shortName => name.split(' (').first;
  String get level => j['level'] as String? ?? 'unseen';
  num? get score => j['score'] as num?;
}

extension type NewsItem(Json j) {
  String get id => j['id'] as String;
  String get title => j['title'] as String? ?? '';
  String get domain => j['domain'] as String? ?? '';
}

extension type PlanSlot(Json j) {
  String get mode => j['mode'] as String? ?? '';
  String get status => j['status'] as String? ?? 'pending';
}

extension type StudyPlan(Json j) {
  bool get ready => j['ready'] == true && j['cycle'] != null && j['week'] != null;
  Json get _cycle => j['cycle'] as Json;
  Json get _week => j['week'] as Json;
  int get week => _int(_week['index']);
  int get weeks => _int(_cycle['weeks']);
  String? get focus => _week['focus_name'] as String?;
  String get startLevel => _cycle['start_level'] as String? ?? '';
  String get targetLevel => _cycle['target_level'] as String? ?? '';
  double get progress => ((_cycle['goal'] as Map?)?['progress'] as num?)?.toDouble() ?? 0;
  List<PlanSlot> get slots => _list(_week['slots']).map(PlanSlot.new).toList();
}

extension type ApiKey(Json j) {
  String get id => j['id'] as String;
  String get name => j['name'] as String;
  String get use => j['use'] as String? ?? '';
  String get url => j['url'] as String? ?? '';
  String get hint => j['hint'] as String? ?? '';
  String get source => j['source'] as String? ?? 'none';
  String? get last4 => j['last4'] as String?;
  bool get broken => j['broken'] == true;
}

extension type Setup(Json j) {
  List<ApiKey> get keys => _list(j['keys']).map(ApiKey.new).toList();
  bool get voiceReady => j['voice_ready'] == true;
  bool get freeMode => (j['local'] as Map?)?['voice'] == true;
}

extension type Usage(Json j) {
  num get month => j['month_usd'] as num? ?? 0;
  num get budget => j['budget_usd'] as num? ?? 0;
  bool get cheap => j['cheap'] == true;
}

extension type Situation(Json j) {
  String get id => j['id'] as String;
  String get title => j['title'] as String? ?? '';
  String get who => j['who'] as String? ?? '';
  int get minutes => _int(j['minutes']);
}

extension type Situations(Json j) {
  String get role => j['role'] as String? ?? '';
  List<Situation> _of(String k) => _list(j[k]).map(Situation.new).toList();
  List<Situation> get personal => _of('personal');
  List<Situation> get saved => _of('saved');
  List<Situation> get community => _of('community');
  List<Situation> get classics => _of('items');
}
