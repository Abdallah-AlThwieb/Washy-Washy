import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';
import 'package:share_plus/share_plus.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;

import '../../core/config/app_config.dart';
import '../../core/l10n/strings.dart';
import '../../core/theme/app_theme.dart';
import '../../data/models.dart';
import '../../data/repository.dart';

/// Live tracking.
///
/// The socket is a nicety, never a correctness dependency: it pushes van
/// positions as they arrive, and a 20-second poll runs alongside it so a
/// dropped connection degrades to a slightly staler map rather than a frozen
/// one. Jordanian mobile data drops often enough that this matters.
class TrackingScreen extends ConsumerStatefulWidget {
  const TrackingScreen({super.key, required this.trackingToken});

  final String trackingToken;

  @override
  ConsumerState<TrackingScreen> createState() => _TrackingScreenState();
}

class _TrackingScreenState extends ConsumerState<TrackingScreen> {
  GoogleMapController? _map;
  io.Socket? _socket;
  Timer? _poll;

  Map<String, dynamic>? _booking;
  LatLng? _cleanerPosition;
  int? _etaMinutes;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
    _connectSocket();
    _poll = Timer.periodic(const Duration(seconds: 20), (_) => _load(silent: true));
  }

  @override
  void dispose() {
    _poll?.cancel();
    _socket?.dispose();
    _map?.dispose();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    try {
      final data = await ref.read(repositoryProvider).trackByToken(widget.trackingToken);
      if (!mounted) return;

      final cleaner = data['cleaner'] as Map<String, dynamic>?;
      setState(() {
        _booking = data;
        _etaMinutes = data['etaMinutes'] as int?;
        _loading = false;
        if (cleaner?['lastLat'] != null && cleaner?['lastLng'] != null) {
          _cleanerPosition = LatLng(
            double.parse('${cleaner!['lastLat']}'),
            double.parse('${cleaner['lastLng']}'),
          );
        }
      });
      _recentre();

      // Once the job is closed there is nothing left to watch.
      final status = BookingStatus.parse(data['status'] as String? ?? '');
      if (status.isTerminal) {
        _poll?.cancel();
        _socket?.disconnect();
      }
    } catch (_) {
      if (!silent && mounted) setState(() => _loading = false);
    }
  }

  void _connectSocket() {
    try {
      _socket = io.io(
        '${AppConfig.apiBaseUrl}/live',
        io.OptionBuilder().setTransports(['websocket']).enableReconnection().build(),
      );

      _socket!.onConnect((_) {
        // The token itself is the authorisation — anyone holding the shared
        // link may watch, and the room exposes no customer PII.
        _socket!.emitWithAck('track', {'trackingToken': widget.trackingToken}, ack: (_) {});
      });

      _socket!.on('position', (data) {
        if (!mounted || data is! Map) return;
        setState(() {
          _cleanerPosition = LatLng(
            (data['lat'] as num).toDouble(),
            (data['lng'] as num).toDouble(),
          );
          _etaMinutes = data['etaMinutes'] as int?;
        });
        _recentre();
      });

      _socket!.on('status', (_) => _load(silent: true));
    } catch (_) {
      // No socket: the poll above carries the screen on its own.
    }
  }

  void _recentre() {
    if (_map == null || _cleanerPosition == null) return;
    _map!.animateCamera(CameraUpdate.newLatLngZoom(_cleanerPosition!, 15));
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    if (_loading) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    if (_booking == null) {
      return Scaffold(
        appBar: AppBar(),
        body: Center(child: Text(s.somethingWentWrong)),
      );
    }

    final status = BookingStatus.parse(_booking!['status'] as String? ?? '');
    final cleaner = _booking!['cleaner'] as Map<String, dynamic>?;
    final cleanerName = (cleaner?['user'] as Map<String, dynamic>?)?['fullName'] as String?;

    return Scaffold(
      appBar: AppBar(
        title: Text(s.trackWash),
        actions: [
          IconButton(
            icon: const Icon(Icons.share_outlined),
            tooltip: s.shareTracking,
            onPressed: () => Share.share(
              '${s.trackWash}: ${AppConfig.apiBaseUrl}/track/${widget.trackingToken}',
            ),
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: Stack(
              children: [
                GoogleMap(
                  initialCameraPosition: CameraPosition(
                    // Amman city centre as a sane default before the first ping.
                    target: _cleanerPosition ?? const LatLng(31.9539, 35.9106),
                    zoom: 13,
                  ),
                  // Match the app: a white map at 2 AM is the wrong answer.
                  style: theme.brightness == Brightness.dark ? AppTheme.mapNightStyle : null,
                  onMapCreated: (controller) {
                    _map = controller;
                    _recentre();
                  },
                  markers: {
                    if (_cleanerPosition != null)
                      Marker(
                        markerId: const MarkerId('cleaner'),
                        position: _cleanerPosition!,
                        icon: BitmapDescriptor.defaultMarkerWithHue(BitmapDescriptor.hueCyan),
                        infoWindow: InfoWindow(title: cleanerName ?? s.cleanerOnTheWay),
                      ),
                  },
                  myLocationButtonEnabled: false,
                  zoomControlsEnabled: false,
                  compassEnabled: false,
                ),

                if (_cleanerPosition == null)
                  Center(
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                      decoration: BoxDecoration(
                        color: theme.colorScheme.surface.withValues(alpha: 0.9),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Text(
                        s.isArabic
                            ? 'سنعرض موقع الفني عند انطلاقه'
                            : "We'll show the van once your cleaner sets off",
                        style: theme.textTheme.bodySmall,
                      ),
                    ),
                  ),
              ],
            ),
          ),

          _StatusPanel(
            status: status,
            cleanerName: cleanerName,
            etaMinutes: _etaMinutes,
            carLabel: _booking!['snapshotCarLabel'] as String? ?? '',
          ),
        ],
      ),
    );
  }
}

class _StatusPanel extends StatelessWidget {
  const _StatusPanel({
    required this.status,
    required this.cleanerName,
    required this.etaMinutes,
    required this.carLabel,
  });

  final BookingStatus status;
  final String? cleanerName;
  final int? etaMinutes;
  final String carLabel;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    // The four states the customer actually cares about, as a progress rail.
    const steps = [
      BookingStatus.assigned,
      BookingStatus.enRoute,
      BookingStatus.arrived,
      BookingStatus.inProgress,
    ];
    final currentIndex = steps.indexOf(status);

    final headline = switch (status) {
      BookingStatus.enRoute => s.cleanerOnTheWay,
      BookingStatus.arrived => s.cleanerArrived,
      BookingStatus.inProgress => s.washInProgress,
      BookingStatus.completed => s.washComplete,
      _ => s.isArabic ? 'تم التعيين' : 'Cleaner assigned',
    };

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 28),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(headline, style: theme.textTheme.titleLarge)),
              if (etaMinutes != null && status == BookingStatus.enRoute)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                    color: theme.colorScheme.primary.withValues(alpha: 0.16),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    s.etaMinutes(etaMinutes!),
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: theme.colorScheme.primary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            carLabel,
            style: theme.textTheme.bodyMedium?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.68),
            ),
          ),

          const SizedBox(height: 18),
          Row(
            children: List.generate(steps.length, (i) {
              final done = currentIndex >= i;
              return Expanded(
                child: Padding(
                  padding: EdgeInsetsDirectional.only(end: i == steps.length - 1 ? 0 : 6),
                  child: Container(
                    height: 6,
                    decoration: BoxDecoration(
                      color: done
                          ? theme.colorScheme.primary
                          : theme.colorScheme.outline.withValues(alpha: 0.4),
                      borderRadius: BorderRadius.circular(3),
                    ),
                  ),
                ),
              );
            }),
          ),

          if (cleanerName != null) ...[
            const SizedBox(height: 18),
            Row(
              children: [
                CircleAvatar(
                  radius: 20,
                  backgroundColor: theme.colorScheme.primary.withValues(alpha: 0.18),
                  child: Text(
                    cleanerName!.characters.first,
                    style: TextStyle(color: theme.colorScheme.primary, fontWeight: FontWeight.w700),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(child: Text(cleanerName!, style: theme.textTheme.titleMedium)),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
