import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';

import '../../core/l10n/strings.dart';
import '../../core/network/api_exception.dart';
import '../../core/theme/app_theme.dart';
import '../../data/repository.dart';

/// Pin a wash location.
///
/// Two halves, and the second one is the important half. Dropping a pin gets a
/// cleaner to the right building; the floor and spot number get them to the
/// right car. In an Amman tower with three basement levels those are entirely
/// different problems, which is why the spot number is a required field rather
/// than an optional note.
///
/// Coverage is checked as the pin moves, so a customer outside a serviceable
/// zone finds out before filling in a form rather than after.
class PinLocationScreen extends ConsumerStatefulWidget {
  const PinLocationScreen({super.key});

  @override
  ConsumerState<PinLocationScreen> createState() => _PinLocationScreenState();
}

class _PinLocationScreenState extends ConsumerState<PinLocationScreen> {
  static const _ammanCentre = LatLng(31.9539, 35.9106);

  GoogleMapController? _map;
  LatLng _pin = _ammanCentre;
  bool? _serviceable;
  bool _checking = false;
  Timer? _debounce;

  final _label = TextEditingController(text: 'Home');
  final _building = TextEditingController();
  final _floor = TextEditingController();
  final _spot = TextEditingController();
  final _notes = TextEditingController();
  bool _hasWater = false;
  bool _hasPower = false;

  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _locateMe();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _map?.dispose();
    for (final c in [_label, _building, _floor, _spot, _notes]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _locateMe() async {
    try {
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        // Falls back to the Amman default; the user can still drag the pin.
        _checkCoverage();
        return;
      }

      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high),
      );
      if (!mounted) return;

      setState(() => _pin = LatLng(position.latitude, position.longitude));
      _map?.animateCamera(CameraUpdate.newLatLngZoom(_pin, 17));
      _checkCoverage();
    } catch (_) {
      _checkCoverage();
    }
  }

  /// Debounced so dragging the map does not fire a request per frame.
  void _checkCoverage() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 500), () async {
      setState(() => _checking = true);
      try {
        final ok = await ref.read(repositoryProvider).isServiceable(
              _pin.latitude,
              _pin.longitude,
            );
        if (mounted) setState(() => _serviceable = ok);
      } catch (_) {
        // Network hiccup: leave it unknown rather than falsely blocking.
        if (mounted) setState(() => _serviceable = null);
      } finally {
        if (mounted) setState(() => _checking = false);
      }
    });
  }

  Future<void> _save() async {
    if (_spot.text.trim().isEmpty) {
      setState(() => _error = S.of(context).parkingSpotWhy);
      return;
    }

    setState(() {
      _saving = true;
      _error = null;
    });

    try {
      await ref.read(repositoryProvider).addLocation(
            label: _label.text.trim().isEmpty ? 'Home' : _label.text.trim(),
            lat: _pin.latitude,
            lng: _pin.longitude,
            parkingSpot: _spot.text.trim(),
            parkingFloor: _floor.text.trim().isEmpty ? null : _floor.text.trim(),
            buildingName: _building.text.trim().isEmpty ? null : _building.text.trim(),
            accessNotes: _notes.text.trim().isEmpty ? null : _notes.text.trim(),
            hasWaterOutlet: _hasWater,
            hasPowerOutlet: _hasPower,
          );
      if (mounted) context.pop();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      appBar: AppBar(title: Text(s.chooseLocation)),
      body: Column(
        children: [
          SizedBox(
            height: 260,
            child: Stack(
              alignment: Alignment.center,
              children: [
                GoogleMap(
                  initialCameraPosition: const CameraPosition(target: _ammanCentre, zoom: 13),
                  style: theme.brightness == Brightness.dark ? AppTheme.mapNightStyle : null,
                  onMapCreated: (controller) => _map = controller,
                  onCameraMove: (position) => _pin = position.target,
                  onCameraIdle: _checkCoverage,
                  myLocationEnabled: true,
                  myLocationButtonEnabled: false,
                  zoomControlsEnabled: false,
                ),

                // A fixed centre pin rather than a draggable marker: the user
                // moves the map under the pin, which is far easier one-handed.
                IgnorePointer(
                  child: Padding(
                    padding: const EdgeInsets.only(bottom: 28),
                    child: Icon(Icons.location_on, size: 42, color: theme.colorScheme.primary),
                  ),
                ),

                Positioned(
                  bottom: 12,
                  right: 12,
                  child: FloatingActionButton.small(
                    onPressed: _locateMe,
                    child: const Icon(Icons.my_location),
                  ),
                ),

                if (_serviceable == false)
                  Positioned(
                    top: 12,
                    left: 16,
                    right: 16,
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                      decoration: BoxDecoration(
                        color: theme.colorScheme.error,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.info_outline, color: Colors.white, size: 18),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              s.isArabic
                                  ? 'لا نغطي هذه المنطقة بعد'
                                  : 'We do not cover this area yet',
                              style: const TextStyle(color: Colors.white, fontSize: 13),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                if (_checking)
                  const Positioned(
                    top: 16,
                    child: SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  ),
              ],
            ),
          ),

          Expanded(
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                TextField(
                  controller: _label,
                  decoration: InputDecoration(
                    labelText: s.isArabic ? 'اسم الموقع' : 'Label',
                    hintText: s.isArabic ? 'المنزل' : 'Home',
                  ),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: _building,
                  decoration: InputDecoration(
                    labelText: s.isArabic ? 'اسم البناية' : 'Building name',
                  ),
                ),
                const SizedBox(height: 14),

                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _floor,
                        decoration: InputDecoration(
                          labelText: s.parkingFloor,
                          hintText: 'B2',
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: TextField(
                        controller: _spot,
                        onChanged: (_) => setState(() => _error = null),
                        decoration: InputDecoration(
                          labelText: '${s.parkingSpot} *',
                          hintText: '14',
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.info_outline,
                        size: 15, color: theme.colorScheme.onSurface.withValues(alpha: 0.6)),
                    const SizedBox(width: 7),
                    Expanded(
                      child: Text(
                        s.parkingSpotWhy,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                        ),
                      ),
                    ),
                  ],
                ),

                const SizedBox(height: 16),
                TextField(
                  controller: _notes,
                  maxLines: 2,
                  decoration: InputDecoration(
                    labelText: s.accessNotes,
                    hintText: s.accessNotesHint,
                    // Reassurance matters here — people hesitate to type a gate
                    // code into an app.
                    helperText: s.isArabic
                        ? 'مشفّرة، ولا تظهر إلا للفني المكلّف'
                        : 'Encrypted, and shown only to the assigned cleaner',
                    helperMaxLines: 2,
                  ),
                ),

                const SizedBox(height: 18),
                SwitchListTile.adaptive(
                  value: _hasWater,
                  onChanged: (v) => setState(() => _hasWater = v),
                  title: Text(s.waterAvailable),
                  subtitle: Text(s.utilityWhy, style: theme.textTheme.bodySmall),
                  contentPadding: EdgeInsets.zero,
                ),
                SwitchListTile.adaptive(
                  value: _hasPower,
                  onChanged: (v) => setState(() => _hasPower = v),
                  title: Text(s.powerAvailable),
                  contentPadding: EdgeInsets.zero,
                ),

                if (_error != null) ...[
                  const SizedBox(height: 12),
                  Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
                ],

                const SizedBox(height: 24),
                FilledButton(
                  onPressed: _saving || _serviceable == false ? null : _save,
                  child: _saving
                      ? SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(strokeWidth: 2.5, color: Theme.of(context).colorScheme.onPrimary),
                        )
                      : Text(s.save),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
