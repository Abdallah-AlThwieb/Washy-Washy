import 'dart:io';

import 'package:camera/camera.dart';
import 'package:flutter/material.dart';

import '../../core/theme.dart';

/// In-app camera for proof photos.
///
/// Deliberately NOT an image picker. A gallery pick would let someone submit
/// yesterday's photo, or a photo of a different car — which defeats the entire
/// point of proof-of-completion. The only way to attach a photo is to take one
/// here, now, with the flash available because most of these are taken in an
/// unlit basement at 2 AM.
class ProofCaptureScreen extends StatefulWidget {
  const ProofCaptureScreen({super.key, required this.kind});

  /// BEFORE | AFTER | DAMAGE_NOTE
  final String kind;

  @override
  State<ProofCaptureScreen> createState() => _ProofCaptureScreenState();
}

class _ProofCaptureScreenState extends State<ProofCaptureScreen> {
  CameraController? _controller;
  FlashMode _flash = FlashMode.auto;
  bool _capturing = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _initCamera();
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  Future<void> _initCamera() async {
    try {
      final cameras = await availableCameras();
      final back = cameras.firstWhere(
        (c) => c.lensDirection == CameraLensDirection.back,
        orElse: () => cameras.first,
      );

      final controller = CameraController(
        back,
        // High, not max: the server downscales to 1600px anyway, and max
        // resolution on a mid-range handset means slow captures and 12 MB
        // files that will not upload from a garage.
        ResolutionPreset.high,
        enableAudio: false,
        imageFormatGroup: ImageFormatGroup.jpeg,
      );

      await controller.initialize();
      await controller.setFlashMode(_flash);

      if (!mounted) return;
      setState(() => _controller = controller);
    } catch (e) {
      if (mounted) setState(() => _error = 'Camera unavailable: $e');
    }
  }

  Future<void> _cycleFlash() async {
    const modes = [FlashMode.auto, FlashMode.always, FlashMode.off];
    final next = modes[(modes.indexOf(_flash) + 1) % modes.length];
    await _controller?.setFlashMode(next);
    setState(() => _flash = next);
  }

  Future<void> _capture() async {
    final controller = _controller;
    if (controller == null || _capturing) return;

    setState(() => _capturing = true);
    try {
      final shot = await controller.takePicture();
      if (mounted) Navigator.of(context).pop(File(shot.path));
    } catch (e) {
      if (mounted) setState(() => (_error = 'Capture failed: $e', _capturing = false).$1);
    }
  }

  @override
  Widget build(BuildContext context) {
    final guidance = switch (widget.kind) {
      'BEFORE' => 'Capture the whole car before you start.\n'
          'This protects you if the customer reports pre-existing damage.',
      'AFTER' => 'Same angle as the before photo, once the car is dry.',
      _ => 'Photograph the empty spot or the issue as evidence.',
    };

    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Text('${widget.kind} photo'),
        actions: [
          IconButton(
            onPressed: _cycleFlash,
            icon: Icon(switch (_flash) {
              FlashMode.always => Icons.flash_on,
              FlashMode.off => Icons.flash_off,
              _ => Icons.flash_auto,
            }),
          ),
        ],
      ),
      body: _error != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(_error!,
                    textAlign: TextAlign.center, style: const TextStyle(color: Colors.white)),
              ),
            )
          : _controller == null
              ? const Center(child: CircularProgressIndicator())
              : Column(
                  children: [
                    Expanded(
                      child: Stack(
                        alignment: Alignment.bottomCenter,
                        children: [
                          CameraPreview(_controller!),
                          Container(
                            width: double.infinity,
                            padding: const EdgeInsets.all(16),
                            color: Colors.black.withValues(alpha: 0.55),
                            child: Text(
                              guidance,
                              textAlign: TextAlign.center,
                              style: const TextStyle(color: Colors.white, height: 1.4),
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      color: Colors.black,
                      padding: const EdgeInsets.symmetric(vertical: 24),
                      child: GestureDetector(
                        onTap: _capture,
                        child: Container(
                          width: 76,
                          height: 76,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            border: Border.all(color: Colors.white, width: 4),
                            color: _capturing ? CleanerTheme.accent : Colors.transparent,
                          ),
                          child: _capturing
                              ? const Padding(
                                  padding: EdgeInsets.all(20),
                                  child: CircularProgressIndicator(
                                      strokeWidth: 3, color: Colors.white),
                                )
                              : const Icon(Icons.camera_alt, color: Colors.white, size: 32),
                        ),
                      ),
                    ),
                  ],
                ),
    );
  }
}
