import 'package:flutter_test/flutter_test.dart';
import 'package:ingleis/core/models.dart';
import 'package:ingleis/core/server_url.dart';
import 'package:ingleis/screens/home.dart';
import 'package:ingleis/screens/onboarding.dart';
import 'package:ingleis/screens/practice.dart';
import 'package:ingleis/screens/room.dart';

import 'fakes.dart';

void main() {
  group('server address', () {
    String ok(String s) => parseServerUrl(s).toString();
    Matcher fails(String code) => throwsA(isA<ServerUrlError>().having((e) => e.code, 'code', code));

    test('fills in what people leave out', () {
      expect(ok(' 192.168.1.20:8088 '), 'http://192.168.1.20:8088');
      expect(ok('nas.local'), startsWith('http://nas.local'));
      expect(ok('ingleis.example.com/practicar?x=1'), 'https://ingleis.example.com');
      expect(ok('https://192.168.1.20'), 'https://192.168.1.20');
      expect(ok('100.101.2.3:8088'), 'http://100.101.2.3:8088');
    });

    test('never sends a password in the clear over the internet', () {
      expect(() => ok('http://ingleis.example.com'), fails('needs_https'));
      expect(() => ok('http://172.32.0.1'), fails('needs_https'));
      expect(() => ok('http://10.0.0.1.example.com'), fails('needs_https'));
    });

    test('rejects what is not an address', () {
      for (final s in ['', 'mi servidor', 'ftp://nas.local', 'https://user:pass@example.com']) {
        expect(() => ok(s), fails('invalid'), reason: s);
      }
    });
  });

  group('streak', () {
    PracticeSession on(String day, {int ms = 60000}) => PracticeSession(session(day: day, activeMs: ms));
    final now = DateTime(2026, 12, 10, 9);

    test('counts back from today or yesterday', () {
      expect(streak([on('2026-12-10'), on('2026-12-09'), on('2026-12-07')], now).days, 2);
      expect(streak([on('2026-12-09'), on('2026-12-08')], now).days, 2);
      expect(streak([on('2026-12-08')], now).days, 0);
      expect(streak([on('2026-12-10', ms: 0)], now).days, 0);
    });

    test('marks the last seven days, today last', () => expect(streak([on('2026-12-10'), on('2026-12-04')], now).week, [true, false, false, false, false, false, true]));
  });

  test('Structures offers the weakest grammar, or three starters', () {
    Skill k(String key, String level, {num? score, String kind = 'grammar'}) => Skill({'key': key, 'name': key, 'kind': kind, 'level': level, 'score': score});
    final seen = [k('a', 'practicing', score: 60), k('b', 'practicing', score: 20), k('c', 'mastered', score: 90), k('d', 'practicing', score: 5, kind: 'vocab')];
    expect(weakest(seen).map((x) => x.key), ['b', 'a']);
    expect(weakest([k('past_simple', 'unseen'), k('zzz', 'unseen')]).map((x) => x.key), ['past_simple']);
  });

  test('the starting level follows the hardest thing picked', () {
    expect(startLevel(['polish', 'freeze']), 'A2');
    expect(startLevel(['polish']), 'B2');
    expect(startLevel([]), 'B1');
  });

  test('clock', () => expect([clockText(0), clockText(61000), clockText(899100)], ['00:00', '01:01', '15:00']));
}
