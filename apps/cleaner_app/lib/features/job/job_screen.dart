import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../data/cleaner_repository.dart';
import '../../core/theme.dart';
import 'proof_capture.dart';

/// The screen a cleaner actually works from.
///
/// Designed for one thumb, in the dark, wearing wet gloves: a single large
/// primary action that advances the job one step, and everything else pushed
/// out of the way. The step order is enforced by the server's state machine,
/// so this screen only ever offers the one legal next move.
class JobScreen extends ConsumerStatefulWidget {
  const JobScreen({super.key, required this.bookingId});

  final String bookingId;

  @override
  ConsumerState<JobScreen> createState() => _JobScreenState();
}

class _JobScreenState extends ConsumerState<JobScreen> {
  Map<String, dynamic>? _job;
  Map<String, dynamic>? _checklist;
  String? _accessNotes;
  bool _loading = true;
  bool _busy = false;
  String? _error;
  bool _areaLeftDry = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final repo = ref.read(cleanerRepositoryProvider);
      final job = await repo.jobDetail(widget.bookingId);
      final checklist = await repo.checklist(widget.bookingId).catchError((_) => <String, dynamic>{});

      // Gate codes are fetched separately and only while assigned, so they are
      // never sitting in a cached job payload.
      String? notes;
      try {
        notes = await repo.accessNotes(widget.bookingId);
      } catch (_) {}

      if (!mounted) return;
      setState(() {
        _job = job;
        _checklist = checklist;
        _accessNotes = notes;
        _areaLeftDry = job['areaLeftDry'] as bool? ?? false;
        _loading = false;
      });
    } catch (e) {
      if (mounted) setState(() => (_error = _message(e), _loading = false).$1);
    }
  }

  String _message(Object error) {
    final response = (error as dynamic)?.response?.data;
    if (response is Map && response['error'] is Map) {
      return response['error']['message']?.toString() ?? 'Something went wrong';
    }
    return 'Something went wrong. Check your connection.';
  }

  Future<Position> _position() => Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high),
      );

  Future<void> _advance() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final repo = ref.read(cleanerRepositoryProvider);
      final position = await _position();
      final status = _job!['status'] as String;

      switch (status) {
        case 'ASSIGNED':
          await repo.enRoute(widget.bookingId, position.latitude, position.longitude);
        case 'EN_ROUTE':
          await repo.arrived(widget.bookingId, position.latitude, position.longitude);
        case 'ARRIVED':
          // The server refuses this without a BEFORE photo, so capture first
          // rather than letting the cleaner hit a wall.
          final captured = await _capture('BEFORE');
          if (!captured) break;
          await repo.startWash(widget.bookingId, position.latitude, position.longitude);
        case 'IN_PROGRESS':
        case 'AWAITING_PROOF':
          final captured = await _capture('AFTER');
          if (!captured) break;
          await repo.completeWash(
            widget.bookingId,
            lat: position.latitude,
            lng: position.longitude,
            areaLeftDry: _areaLeftDry,
          );
      }

      await _load();
    } catch (e) {
      if (mounted) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<bool> _capture(String kind) async {
    final file = await Navigator.of(context).push<File>(
      MaterialPageRoute(builder: (_) => ProofCaptureScreen(kind: kind)),
    );
    if (file == null) return false;

    final position = await _position();
    await ref.read(cleanerRepositoryProvider).uploadProof(
          bookingId: widget.bookingId,
          kind: kind,
          file: file,
          lat: position.latitude,
          lng: position.longitude,
        );
    return true;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    if (_loading) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (_job == null) {
      return Scaffold(appBar: AppBar(), body: Center(child: Text(_error ?? 'Job not found')));
    }

    final job = _job!;
    final status = job['status'] as String;
    final location = job['location'] as Map<String, dynamic>? ?? const {};
    final vehicle = job['vehicle'] as Map<String, dynamic>? ?? const {};
    final customer = job['customer'] as Map<String, dynamic>? ?? const {};
    final package = job['package'] as Map<String, dynamic>? ?? const {};

    final canComplete = _checklist?['canComplete'] as bool? ?? false;

    return Scaffold(
      appBar: AppBar(title: Text(job['reference'] as String? ?? '')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          // ── Finding the car. The single most important block on screen. ──
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              color: CleanerTheme.accent.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(CleanerTheme.radius),
              border: Border.all(color: CleanerTheme.accent.withValues(alpha: 0.5)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('WHERE THE CAR IS',
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: CleanerTheme.accent,
                      letterSpacing: 1.2,
                    )),
                const SizedBox(height: 10),
                Text(
                  [location['parkingFloor'], location['parkingSpot']]
                      .where((v) => v != null && '$v'.isNotEmpty)
                      .join('  ·  '),
                  style: theme.textTheme.displaySmall?.copyWith(color: CleanerTheme.accent),
                ),
                const SizedBox(height: 6),
                Text(
                  '${location['buildingName'] ?? ''}\n${location['addressLine'] ?? ''}'.trim(),
                  style: theme.textTheme.bodyMedium,
                ),
                if (_accessNotes != null && _accessNotes!.isNotEmpty) ...[
                  const SizedBox(height: 14),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.25),
                      borderRadius: BorderRadius.circular(CleanerTheme.radius),
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Icon(Icons.vpn_key_outlined, size: 17),
                        const SizedBox(width: 8),
                        Expanded(child: Text(_accessNotes!, style: theme.textTheme.bodyMedium)),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),

          const SizedBox(height: 16),

          _Card(children: [
            _Row('Vehicle',
                '${vehicle['color'] ?? ''} ${vehicle['make'] ?? ''} ${vehicle['model'] ?? ''}'),
            _Row('Plate', vehicle['plateNumber']?.toString() ?? ''),
            _Row('Package', package['nameEn']?.toString() ?? ''),
            if (job['siteWaterAvailable'] == true)
              const _Row('On-site water', 'Yes — customer has a tap'),
            if (job['customerNote'] != null && '${job['customerNote']}'.isNotEmpty)
              _Row('Customer note', job['customerNote'].toString()),
          ]),

          const SizedBox(height: 16),

          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => launchUrl(
                    Uri.parse(
                      'google.navigation:q=${job['snapshotLat']},${job['snapshotLng']}&mode=d',
                    ),
                    mode: LaunchMode.externalApplication,
                  ),
                  icon: const Icon(Icons.navigation_outlined),
                  label: const Text('Navigate'),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: customer['phone'] == null
                      ? null
                      : () => launchUrl(Uri.parse('tel:${customer['phone']}')),
                  icon: const Icon(Icons.phone_outlined),
                  label: const Text('Call'),
                ),
              ),
            ],
          ),

          const SizedBox(height: 20),
          _ProgressRail(status: status),

          // ── Completion gate ──
          if (status == 'IN_PROGRESS' || status == 'AWAITING_PROOF') ...[
            const SizedBox(height: 20),
            _Card(children: [
              _ChecklistRow('Before photo', _checklist?['beforePhoto'] as bool? ?? false),
              _ChecklistRow('After photo', _checklist?['afterPhoto'] as bool? ?? false),
              const SizedBox(height: 6),
              // Not a formality: a wet floor in an underground garage is a real
              // liability, and the server refuses COMPLETED without this.
              CheckboxListTile(
                value: _areaLeftDry,
                onChanged: (v) => setState(() => _areaLeftDry = v ?? false),
                title: const Text('Parking spot left dry and clean'),
                subtitle: const Text('Required before you can finish'),
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
              ),
            ]),
          ],

          if (_error != null) ...[
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: theme.colorScheme.error.withValues(alpha: 0.14),
                borderRadius: BorderRadius.circular(CleanerTheme.radius),
              ),
              child: Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
            ),
          ],

          const SizedBox(height: 24),

          if (status == 'ARRIVED') ...[
            TextButton.icon(
              onPressed: _busy ? null : _reportUnreachable,
              icon: const Icon(Icons.car_crash_outlined, size: 18),
              label: const Text("Car isn't here / can't access"),
              style: TextButton.styleFrom(foregroundColor: theme.colorScheme.error),
            ),
            const SizedBox(height: 8),
          ],
        ],
      ),

      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: FilledButton(
            onPressed: _busy || _isTerminal(status) || (_needsDryConfirm(status) && !_areaLeftDry)
                ? null
                : _advance,
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(64)),
            child: _busy
                ? SizedBox(
                    width: 24,
                    height: 24,
                    child: CircularProgressIndicator(strokeWidth: 2.5, color: Theme.of(context).colorScheme.onPrimary),
                  )
                : Text(
                    _actionLabel(status, canComplete),
                    style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
                  ),
          ),
        ),
      ),
    );
  }

  bool _isTerminal(String status) => const {
        'COMPLETED',
        'CANCELLED_BY_CUSTOMER',
        'CANCELLED_BY_OPS',
        'FAILED_UNREACHABLE',
      }.contains(status);

  bool _needsDryConfirm(String status) => status == 'IN_PROGRESS' || status == 'AWAITING_PROOF';

  String _actionLabel(String status, bool canComplete) => switch (status) {
        'ASSIGNED' => 'Start driving',
        'EN_ROUTE' => "I've arrived",
        'ARRIVED' => 'Take BEFORE photo & start',
        'IN_PROGRESS' || 'AWAITING_PROOF' => 'Take AFTER photo & finish',
        'COMPLETED' => 'Completed',
        _ => 'Closed',
      };

  Future<void> _reportUnreachable() async {
    final controller = TextEditingController();
    final reason = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text("Can't reach the car"),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'Wait at least 10 minutes and try calling the customer first. '
              'Upload a photo of the empty spot as evidence.',
            ),
            const SizedBox(height: 14),
            TextField(
              controller: controller,
              maxLines: 3,
              decoration: const InputDecoration(
                hintText: 'What happened? (e.g. spot B2-14 is empty, no answer on two calls)',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            onPressed: () => Navigator.pop(context, controller.text),
            child: const Text('Report'),
          ),
        ],
      ),
    );

    if (reason == null || reason.trim().length < 10) return;

    setState(() => _busy = true);
    try {
      // Evidence first — the server rejects the report without a photo.
      await _capture('DAMAGE_NOTE');
      final position = await _position();
      await ref.read(cleanerRepositoryProvider).markUnreachable(
            widget.bookingId,
            reason: reason.trim(),
            lat: position.latitude,
            lng: position.longitude,
          );
      await _load();
    } catch (e) {
      if (mounted) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }
}

// ── Small building blocks ───────────────────────────────────────────────────

class _Card extends StatelessWidget {
  const _Card({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: Theme.of(context).colorScheme.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(CleanerTheme.radius),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: children),
      );
}

class _Row extends StatelessWidget {
  const _Row(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 120,
            child: Text(label,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                )),
          ),
          Expanded(child: Text(value, style: theme.textTheme.bodyMedium)),
        ],
      ),
    );
  }
}

class _ChecklistRow extends StatelessWidget {
  const _ChecklistRow(this.label, this.done);
  final String label;
  final bool done;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(
          children: [
            Icon(
              done ? Icons.check_circle : Icons.radio_button_unchecked,
              color: done ? CleanerTheme.success : Theme.of(context).colorScheme.outline,
              size: 21,
            ),
            const SizedBox(width: 10),
            Text(label, style: Theme.of(context).textTheme.bodyMedium),
          ],
        ),
      );
}

class _ProgressRail extends StatelessWidget {
  const _ProgressRail({required this.status});
  final String status;

  static const _steps = ['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED'];
  static const _labels = ['Assigned', 'Driving', 'On site', 'Washing', 'Done'];

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    var index = _steps.indexOf(status);
    if (status == 'AWAITING_PROOF') index = 3;

    return Row(
      children: List.generate(_steps.length, (i) {
        final done = index >= i;
        return Expanded(
          child: Column(
            children: [
              Container(
                height: 6,
                margin: EdgeInsetsDirectional.only(end: i == _steps.length - 1 ? 0 : 4),
                decoration: BoxDecoration(
                  color: done ? CleanerTheme.accent : theme.colorScheme.outline,
                  borderRadius: BorderRadius.circular(3),
                ),
              ),
              const SizedBox(height: 6),
              Text(
                _labels[i],
                style: theme.textTheme.labelSmall?.copyWith(
                  color: done
                      ? CleanerTheme.accent
                      : theme.colorScheme.onSurface.withValues(alpha: 0.5),
                ),
              ),
            ],
          ),
        );
      }),
    );
  }
}
