import 'dart:async';

import 'package:dio/dio.dart';

import '../config/env.dart';
import '../storage/secure_storage.dart';
import 'auth_event_bus.dart';
import 'api_exception.dart';
import 'maintenance_event_bus.dart';
import 'module_event_bus.dart';

/// One shared Dio instance for the whole app. Attaches the tenant + auth
/// headers every request needs and transparently retries a single 401 with
/// a refreshed access token — everything downstream (repositories) just
/// awaits a normal response or catches a normal [DioException].
class DioClient {
  DioClient(
    this._storage,
    this._authEventBus, [
    this._maintenanceBus,
    this._moduleBus,
  ]) {
    dio = Dio(
      BaseOptions(
        baseUrl: Env.apiBaseUrl,
        connectTimeout: const Duration(seconds: 15),
        receiveTimeout: const Duration(seconds: 15),
      ),
    );
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: _onRequest,
        onError: _onError,
      ),
    );
  }

  late final Dio dio;
  final SecureStorage _storage;
  final AuthEventBus _authEventBus;
  final MaintenanceEventBus? _maintenanceBus;
  final ModuleEventBus? _moduleBus;

  Completer<_RefreshResult>? _refreshInFlight;

  /// Waits between refresh attempts when the server could not answer
  /// (network error, timeout, 429, 5xx). Three tries in about 10 s, which
  /// stays inside the API's 30 s retry grace window. Tests set it to zero.
  List<Duration> refreshRetryDelays = const [
    Duration(seconds: 1),
    Duration(seconds: 3),
  ];

  /// Longest wait honoured from a 429's Retry-After header.
  static const _maxRetryAfter = Duration(seconds: 10);

  Future<void> _onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    final slug = await _storage.readTenantSlug();
    if (slug != null && slug.isNotEmpty) {
      options.headers['X-Tenant-Slug'] = slug;
    }
    final token = await _storage.readAccessToken();
    if (token != null && token.isNotEmpty) {
      options.headers['Authorization'] = 'Bearer $token';
    }
    handler.next(options);
  }

  Future<void> _onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    final request = err.requestOptions;

    // Maintenance mode (gym or platform switch): every tenant request answers
    // 503 MAINTENANCE. Surface it to the app-wide overlay and pass the error
    // on untouched — it is neither an auth failure nor a generic server error.
    if (err.response?.statusCode == 503) {
      final mapped = ApiException.fromResponseData(err.response?.data, 503);
      if (mapped.isMaintenance) {
        _maintenanceBus?.notify(const MaintenanceSignal());
        handler.next(err);
        return;
      }
    }

    // A switched-off module answers 403 "This module is currently
    // unavailable.": tell the session so it re-reads the gym's feature flags
    // (the UI then hides the module). The error itself passes on untouched.
    if (err.response?.statusCode == 403 &&
        ApiException.fromResponseData(err.response?.data, 403)
            .isModuleUnavailable) {
      _moduleBus?.notifyModuleUnavailable();
      handler.next(err);
      return;
    }

    final isUnauthorized = err.response?.statusCode == 401;
    final hadAuthHeader = request.headers['Authorization'] != null;
    final alreadyRetried = request.extra['retriedAfterRefresh'] == true;

    // Only auto-refresh requests that were actually authenticated calls —
    // login/OTP/forgot-password never carry a bearer token, so a 401 there
    // is a real credential failure, not an expired session.
    // The refresh call itself must never trigger a refresh: it would await
    // its own in-flight completer and hang forever.
    final isRefreshCall = request.path.endsWith('/auth/refresh');
    if (!isUnauthorized || !hadAuthHeader || alreadyRetried || isRefreshCall) {
      handler.next(err);
      return;
    }

    final result = await _refreshSession();
    if (result != _RefreshResult.ok) {
      // Only a real "no" from the server ends the session. When the server
      // could not answer (offline, timeout, 429, 5xx, maintenance) the saved
      // tokens stay, this request fails, and the next request tries again.
      if (result == _RefreshResult.rejected) {
        _authEventBus.notifyForcedLogout();
      }
      handler.next(err);
      return;
    }

    try {
      final newToken = await _storage.readAccessToken();
      final retryOptions = request
          .copyWith(extra: {...request.extra, 'retriedAfterRefresh': true});
      if (newToken != null) {
        retryOptions.headers['Authorization'] = 'Bearer $newToken';
      }
      final response = await dio.fetch<dynamic>(retryOptions);
      handler.resolve(response);
    } on DioException catch (retryError) {
      handler.next(retryError);
    }
  }

  /// De-duplicated — if several requests 401 at once, only one refresh call
  /// is made and the rest await its result.
  Future<_RefreshResult> _refreshSession() {
    final inFlight = _refreshInFlight;
    if (inFlight != null) return inFlight.future;

    final completer = Completer<_RefreshResult>();
    _refreshInFlight = completer;
    _runRefresh()
        .then(
          completer.complete,
          onError: (Object _) => completer.complete(_RefreshResult.unavailable),
        )
        .whenComplete(() => _refreshInFlight = null);
    return completer.future;
  }

  Future<_RefreshResult> _runRefresh() async {
    final actorType = await _storage.readActorType();
    final refreshToken = await _storage.readRefreshToken();
    if (actorType == null || refreshToken == null) {
      return _RefreshResult.rejected;
    }
    final path =
        actorType == ActorType.staff ? '/auth/refresh' : '/member/auth/refresh';
    final slug = await _storage.readTenantSlug();

    for (var attempt = 0;; attempt++) {
      Duration? retryAfter;
      try {
        final response = await dio.post<Map<String, dynamic>>(
          path,
          data: {'refreshToken': refreshToken},
          options: Options(
            headers: {if (slug != null) 'X-Tenant-Slug': slug},
            // Shorter than the app default so every retry still lands
            // inside the API's 30 s grace window.
            sendTimeout: const Duration(seconds: 10),
            receiveTimeout: const Duration(seconds: 10),
          ),
        );
        final data = response.data?['data'] as Map<String, dynamic>?;
        final newAccessToken = data?['accessToken'] as String?;
        final newRefreshToken = data?['refreshToken'] as String?;
        if (newAccessToken == null) return _RefreshResult.unavailable;
        await _storage.saveAccessToken(newAccessToken);
        if (newRefreshToken != null) {
          await _storage.saveSession(
            actorType: actorType,
            accessToken: newAccessToken,
            refreshToken: newRefreshToken,
          );
        }
        return _RefreshResult.ok;
      } on DioException catch (e) {
        final status = e.response?.statusCode;
        if (status != null && status >= 400 && status < 500 && status != 429) {
          return _RefreshResult.rejected;
        }
        // Maintenance answers the same until it is switched off: no point
        // retrying now, and the session is still good.
        if (status == 503 &&
            ApiException.fromResponseData(e.response?.data, 503)
                .isMaintenance) {
          return _RefreshResult.unavailable;
        }
        if (status == 429) retryAfter = _parseRetryAfter(e.response);
      }
      if (attempt >= refreshRetryDelays.length) {
        return _RefreshResult.unavailable;
      }
      await Future<void>.delayed(retryAfter ?? refreshRetryDelays[attempt]);
    }
  }

  Duration? _parseRetryAfter(Response<dynamic>? response) {
    final raw = response?.headers.value('retry-after');
    final seconds = raw == null ? null : int.tryParse(raw.trim());
    if (seconds == null || seconds < 0) return null;
    final wait = Duration(seconds: seconds);
    return wait > _maxRetryAfter ? _maxRetryAfter : wait;
  }
}

/// How a refresh ended: [ok] new tokens saved; [rejected] the server said no
/// (sign out); [unavailable] the server could not answer (keep the session).
enum _RefreshResult { ok, rejected, unavailable }
