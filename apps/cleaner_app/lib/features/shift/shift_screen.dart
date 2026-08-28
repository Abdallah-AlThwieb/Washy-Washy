import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:intl/intl.dart';

import '../../core/theme.dart';
import '../../data/cleaner_repository.dart';
import '../job/job_screen.dart';

/// The cleaner's home screen: shift toggle, live offers, tonight's route.
///
/// Location pings run from here for the whole shift. Fifteen seconds is the
/// compromise: frequent enough that the customer's tracking map feels live,
/// sparse enough not to flatten the phone battery over a six-hour night run.
class ShiftScreen extends ConsumerStatefulWidget {
  const ShiftScreen({super.key});

  @override
  ConsumerState<ShiftScreen> createState() => _ShiftScreenState();
}

class _ShiftScreenState extends ConsumerState<ShiftScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  bool _busy = false;
  String? _error;
  Timer? _pingTimer;
  Timer? _refreshTimer;

  @override
  void initState() {
    super.initState();
    _load();
    // Poll for new offers. Push is the primary channel; this is the safety net
    // for a phone that has throttled background notifications.
    _refreshTimer = Timer.periodic(const Duration(seconds: 20), (_) => _load(silent: true));
  }

  @override
  void dispose() {
    _pingTimer?.cancel();
    _refreshTimer?.cancel();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    try {
      final data = await ref.read(cleanerRepositoryProvider).myJobs();
      if (!mounted) return;
      setState(() {
        _data = data;
        _loading = false;
        _error = null;
      });
      _syncPingTimer();
    } catch (e) {
      if (!silent && mounted) setState(() => (_error = 'Could not load jobs', _loading = false).$1);
    }
  }

  bool get _onShift => (_data?['profile'] as Map<String, dynamic>?)?['isOnShift'] as bool? ?? false;

  void _syncPingTimer() {
    if (_onShift && _pingTimer == null) {
      _pingTimer = Timer.periodic(const Duration(seconds: 15), (_) => _ping());
      _ping();
    } else if (!_onShift) {
      _pingTimer?.cancel();
      _pingTimer = null;
    }
  }

  Future<void> _ping() async {
    try {
      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high),
      );
      await ref.read(cleanerRepositoryProvider).ping(
            lat: position.latitude,
            lng: position.longitude,
            heading: position.heading,
            speedKph: position.speed * 3.6,
          );
    } catch (_) {
      // A missed ping is not worth surfacing — the next one is 15s away.
    }
  }

  Future<void> _toggleShift() async {
    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final repo = ref.read(cleanerRepositoryProvider);

      if (_onShift) {
        // The server refuses this while jobs are open, and says how many.
        await repo.endShift();
      } else {
        var permission = await Geolocator.checkPermission();
        if (permission == LocationPermission.denied) {
          permission = await Geolocator.requestPermission();
        }
        if (permission == LocationPermission.denied ||
            permission == LocationPermission.deniedForever) {
          setState(() => _error =
              'Location permission is required to go on shift — dispatch needs your position.');
          return;
        }

        final position = await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(accuracy: LocationAccuracy.high),
        );
        await repo.startShift(lat: position.latitude, lng: position.longitude);
      }

      await _load();
    } catch (e) {
      final response = (e as dynamic)?.response?.data;
      final message = response is Map && response['error'] is Map
          ? response['error']['message']?.toString()
          : null;
      if (mounted) setState(() => _error = message ?? 'Could not change shift state');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    if (_loading) return const Scaffold(body: Center(child: CircularProgressIndicator()));

    final profile = _data?['profile'] as Map<String, dynamic>? ?? const {};
    final van = profile['van'] as Map<String, dynamic>?;
    final offers = _data?['offers'] as List<dynamic>? ?? const [];
    final active = _data?['active'] as List<dynamic>? ?? const [];
    final route = _data?['nightRoute'] as Map<String, dynamic>?;

    return Scaffold(
      appBar: AppBar(
        title: Text((profile['user'] as Map<String, dynamic>?)?['fullName']?.toString() ?? 'Washy Washy'),
        actions: [
          if (van != null)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: 16),
              child: Center(
                child: Text(van['code']?.toString() ?? '',
                    style: theme.textTheme.labelLarge?.copyWith(color: CleanerTheme.accent)),
              ),
            ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            _ShiftToggle(
              onShift: _onShift,
              busy: _busy,
              onToggle: _toggleShift,
              waterRemaining: van?['waterRemainingL'] as int?,
              waterCapacity: van?['waterCapacityL'] as int?,
            ),

            if (_error != null) ...[
              const SizedBox(height: 14),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: CleanerTheme.danger.withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(CleanerTheme.radius),
                ),
                child: Text(_error!, style: const TextStyle(color: CleanerTheme.danger)),
              ),
            ],

            // Offers expire in 45 seconds, so they go straight to the top.
            if (offers.isNotEmpty) ...[
              const SizedBox(height: 24),
              Text('New offers', style: theme.textTheme.titleMedium),
              const SizedBox(height: 12),
              ...offers.map((offer) => Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: _OfferCard(
                      offer: offer as Map<String, dynamic>,
                      onAccept: () async {
                        await ref
                            .read(cleanerRepositoryProvider)
                            .acceptOffer(offer['booking']['id'] as String);
                        await _load();
                      },
                      onDecline: () async {
                        await ref
                            .read(cleanerRepositoryProvider)
                            .declineOffer(offer['booking']['id'] as String);
                        await _load();
                      },
                    ),
                  )),
            ],

            if (route != null) ...[
              const SizedBox(height: 24),
              _NightRouteCard(route: route),
            ],

            const SizedBox(height: 24),
            Text(
              route != null ? "Tonight's stops" : 'My jobs',
              style: theme.textTheme.titleMedium,
            ),
            const SizedBox(height: 12),

            if (active.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 32),
                child: Center(
                  child: Text(
                    _onShift ? 'No jobs right now.' : 'Go on shift to receive jobs.',
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                    ),
                  ),
                ),
              )
            else
              ...active.map((job) => Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: _JobCard(
                      job: job as Map<String, dynamic>,
                      onTap: () async {
                        await Navigator.of(context).push(MaterialPageRoute(
                          builder: (_) => JobScreen(bookingId: job['id'] as String),
                        ));
                        await _load();
                      },
                    ),
                  )),
          ],
        ),
      ),
    );
  }
}

// ── Shift toggle ────────────────────────────────────────────────────────────

class _ShiftToggle extends StatelessWidget {
  const _ShiftToggle({
    required this.onShift,
    required this.busy,
    required this.onToggle,
    this.waterRemaining,
    this.waterCapacity,
  });

  final bool onShift;
  final bool busy;
  final VoidCallback onToggle;
  final int? waterRemaining;
  final int? waterCapacity;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final waterPct = (waterRemaining != null && waterCapacity != null && waterCapacity! > 0)
        ? waterRemaining! / waterCapacity!
        : null;

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: onShift
            ? CleanerTheme.success.withValues(alpha: 0.14)
            : theme.colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(CleanerTheme.radius),
        border: Border.all(
          color: onShift ? CleanerTheme.success : theme.colorScheme.outline,
        ),
      ),
      child: Column(
        children: [
          Row(
            children: [
              Container(
                width: 12,
                height: 12,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: onShift ? CleanerTheme.success : theme.colorScheme.outline,
                ),
              ),
              const SizedBox(width: 10),
              Text(
                onShift ? 'On shift' : 'Off shift',
                style: theme.textTheme.titleLarge,
              ),
              const Spacer(),
              Switch.adaptive(value: onShift, onChanged: busy ? null : (_) => onToggle()),
            ],
          ),

          // Water is the binding constraint on a night route — how many more
          // cars this van can physically do before it has to refill.
          if (waterPct != null) ...[
            const SizedBox(height: 16),
            Row(
              children: [
                const Icon(Icons.water_drop_outlined, size: 17),
                const SizedBox(width: 8),
                Text('$waterRemaining L of $waterCapacity L',
                    style: theme.textTheme.bodyMedium),
                const Spacer(),
                Text(
                  '≈ ${(waterRemaining! / 18).floor()} washes left',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: waterPct < 0.2 ? CleanerTheme.warning : null,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(CleanerTheme.radius),
              child: LinearProgressIndicator(
                value: waterPct,
                minHeight: 7,
                color: waterPct < 0.2 ? CleanerTheme.warning : CleanerTheme.accent,
                backgroundColor: theme.colorScheme.outline.withValues(alpha: 0.4),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

// ── Cards ───────────────────────────────────────────────────────────────────

class _OfferCard extends StatelessWidget {
  const _OfferCard({required this.offer, required this.onAccept, required this.onDecline});

  final Map<String, dynamic> offer;
  final VoidCallback onAccept;
  final VoidCallback onDecline;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final booking = offer['booking'] as Map<String, dynamic>;
    final expiresAt = DateTime.tryParse(offer['expiresAt']?.toString() ?? '');
    final secondsLeft = expiresAt == null
        ? 0
        : expiresAt.difference(DateTime.now().toUtc()).inSeconds.clamp(0, 999);

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: CleanerTheme.accent.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(CleanerTheme.radius),
        border: Border.all(color: CleanerTheme.accent),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(booking['snapshotCarLabel']?.toString() ?? '',
                    style: theme.textTheme.titleMedium),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                decoration: BoxDecoration(
                  color: secondsLeft < 15 ? CleanerTheme.danger : CleanerTheme.accent,
                  borderRadius: BorderRadius.circular(CleanerTheme.radius),
                ),
                child: Text('${secondsLeft}s',
                    style: const TextStyle(
                        color: CleanerTheme.espresso, fontWeight: FontWeight.w700, fontSize: 12)),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            '${booking['snapshotParkingFloor'] ?? ''} ${booking['snapshotParkingSpot'] ?? ''}'
                    ' · ${offer['distanceM'] ?? '?'} m away'
                .trim(),
            style: theme.textTheme.bodySmall,
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(onPressed: onDecline, child: const Text('Pass')),
              ),
              const SizedBox(width: 12),
              Expanded(
                flex: 2,
                child: FilledButton(
                  onPressed: onAccept,
                  style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
                  child: const Text('Accept'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _JobCard extends StatelessWidget {
  const _JobCard({required this.job, required this.onTap});

  final Map<String, dynamic> job;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final location = job['location'] as Map<String, dynamic>? ?? const {};
    final sequence = job['routeSequence'] as int?;

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(CleanerTheme.radius),
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: theme.colorScheme.surfaceContainerHighest,
            borderRadius: BorderRadius.circular(CleanerTheme.radius),
          ),
          child: Row(
            children: [
              if (sequence != null)
                Container(
                  width: 36,
                  height: 36,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: CleanerTheme.accent.withValues(alpha: 0.18),
                    borderRadius: BorderRadius.circular(CleanerTheme.radius),
                  ),
                  child: Text('$sequence',
                      style: theme.textTheme.titleMedium?.copyWith(color: CleanerTheme.accent)),
                ),
              if (sequence != null) const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(job['snapshotCarLabel']?.toString() ?? '',
                        style: theme.textTheme.titleMedium),
                    const SizedBox(height: 3),
                    Text(
                      [location['parkingFloor'], location['parkingSpot']]
                          .where((v) => v != null && '$v'.isNotEmpty)
                          .join(' · '),
                      style: theme.textTheme.bodySmall?.copyWith(color: CleanerTheme.accent),
                    ),
                  ],
                ),
              ),
              Text(
                (job['status']?.toString() ?? '').replaceAll('_', ' '),
                style: theme.textTheme.labelSmall,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _NightRouteCard extends StatelessWidget {
  const _NightRouteCard({required this.route});
  final Map<String, dynamic> route;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final planned = route['plannedStops'] as int? ?? 0;
    final completed = route['completedStops'] as int? ?? 0;
    final windowEnd = DateTime.tryParse(route['windowEnd']?.toString() ?? '');

    return Container(
      padding: const EdgeInsets.all(18),
      // Flat card brown with a gold hairline. The identity is matte, so the
      // night route does not get a gradient — it gets the accent.
      decoration: BoxDecoration(
        color: CleanerTheme.card,
        borderRadius: BorderRadius.circular(CleanerTheme.radius),
        border: Border.all(color: CleanerTheme.gold),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.bedtime_outlined, color: CleanerTheme.nightAccent),
              const SizedBox(width: 10),
              Expanded(
                child: Text(route['code']?.toString() ?? 'Night route',
                    style: theme.textTheme.titleMedium),
              ),
              Text('$completed / $planned', style: theme.textTheme.titleMedium),
            ],
          ),
          const SizedBox(height: 12),
          ClipRRect(
            borderRadius: BorderRadius.circular(CleanerTheme.radius),
            child: LinearProgressIndicator(
              value: planned == 0 ? 0 : completed / planned,
              minHeight: 7,
              color: CleanerTheme.nightAccent,
              backgroundColor: CleanerTheme.edge,
            ),
          ),
          if (windowEnd != null) ...[
            const SizedBox(height: 10),
            Text(
              // The 06:00 wall is a hard stop, so it is stated plainly.
              'Route must finish by ${DateFormat('h:mm a').format(windowEnd.toLocal())}',
              style: theme.textTheme.bodySmall?.copyWith(
                color: Colors.white.withValues(alpha: 0.7),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
