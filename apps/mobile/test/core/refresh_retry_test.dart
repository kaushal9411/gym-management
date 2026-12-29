import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gym_saas_mobile/core/network/auth_event_bus.dart';
import 'package:gym_saas_mobile/core/network/dio_client.dart';
import 'package:gym_saas_mobile/core/network/maintenance_event_bus.dart';
import 'package:gym_saas_mobile/core/storage/secure_storage.dart';
import 'package:mocktail/mocktail.dart';

class _Storage extends Mock implements SecureStorage {}

/// A scripted server: `route` returns (status, body) or throws to simulate
/// a dropped connection.
class _Adapter implements HttpClientAdapter {
  _Adapter(this.route);

  final (int, Map<String, Object?>) Function(RequestOptions, int) route;
  final paths = <String>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    paths.add(options.path);
    final refreshCalls = paths.where((p) => p.endsWith('/refresh')).length;
    final (status, body) = route(options, refreshCalls);
    return ResponseBody.fromBytes(
      utf8.encode(jsonEncode(body)),
      status,
      headers: {
        Headers.contentTypeHeader: ['application/json; charset=utf-8'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

const _expired = (401, <String, Object?>{'success': false, 'message': 'x'});
const _okRefresh = (
  200,
  <String, Object?>{
    'success': true,
    'data': {'accessToken': 'new-at', 'refreshToken': 'new-rt'},
  },
);

void main() {
  setUpAll(() => registerFallbackValue(ActorType.staff));

  late _Storage storage;
  late AuthEventBus authBus;
  late int forcedLogouts;

  setUp(() {
    storage = _Storage();
    when(() => storage.readTenantSlug()).thenAnswer((_) async => 'gym');
    when(() => storage.readAccessToken()).thenAnswer((_) async => 'tok');
    when(() => storage.readRefreshToken()).thenAnswer((_) async => 'ref');
    when(() => storage.readActorType())
        .thenAnswer((_) async => ActorType.member);
    when(() => storage.saveAccessToken(any())).thenAnswer((_) async {});
    when(
      () => storage.saveSession(
        actorType: any(named: 'actorType'),
        accessToken: any(named: 'accessToken'),
        refreshToken: any(named: 'refreshToken'),
      ),
    ).thenAnswer((_) async {});
    authBus = AuthEventBus();
    forcedLogouts = 0;
    authBus.onForcedLogout.listen((_) => forcedLogouts++);
  });

  DioClient client(_Adapter adapter) {
    final c = DioClient(storage, authBus, MaintenanceEventBus())
      ..refreshRetryDelays = const [Duration.zero, Duration.zero];
    c.dio.httpClientAdapter = adapter;
    return c;
  }

  for (final (label, failure) in [
    ('503', (503, <String, Object?>{'message': 'Down'})),
    ('500', (500, <String, Object?>{'message': 'Boom'})),
    ('429', (429, <String, Object?>{'message': 'Slow down'})),
  ]) {
    test('refresh failing with $label retries 3 times and keeps the session',
        () async {
      final adapter = _Adapter(
        (o, _) => o.path.endsWith('/refresh') ? failure : _expired,
      );
      await expectLater(
        client(adapter).dio.get<dynamic>('/member/me'),
        throwsA(isA<DioException>()),
      );
      await Future<void>.delayed(Duration.zero);
      expect(
        adapter.paths.where((p) => p == '/member/auth/refresh'),
        hasLength(3),
      );
      expect(forcedLogouts, 0);
    });
  }

  test('a dropped connection on refresh keeps the session', () async {
    final adapter = _Adapter((o, _) {
      if (o.path.endsWith('/refresh')) {
        throw const SocketException('Network is unreachable');
      }
      return _expired;
    });
    await expectLater(
      client(adapter).dio.get<dynamic>('/member/me'),
      throwsA(isA<DioException>()),
    );
    await Future<void>.delayed(Duration.zero);
    expect(forcedLogouts, 0);
  });

  test('a refresh that recovers on the second try saves the new tokens',
      () async {
    var meCalls = 0;
    final adapter = _Adapter((o, refreshCalls) {
      if (o.path.endsWith('/refresh')) {
        return refreshCalls == 1 ? (503, {'message': 'Down'}) : _okRefresh;
      }
      meCalls++;
      return meCalls == 1 ? _expired : (200, {'success': true, 'data': {}});
    });
    final res = await client(adapter).dio.get<dynamic>('/member/me');
    expect(res.statusCode, 200);
    expect(forcedLogouts, 0);
    verify(
      () => storage.saveSession(
        actorType: ActorType.member,
        accessToken: 'new-at',
        refreshToken: 'new-rt',
      ),
    ).called(1);
  });

  test('a real rejection (401) signs out without retrying', () async {
    final adapter = _Adapter((o, _) => _expired);
    await expectLater(
      client(adapter).dio.get<dynamic>('/member/me'),
      throwsA(isA<DioException>()),
    );
    await Future<void>.delayed(Duration.zero);
    expect(
      adapter.paths.where((p) => p == '/member/auth/refresh'),
      hasLength(1),
    );
    expect(forcedLogouts, 1);
  });
}
