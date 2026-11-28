// A camera-free MobileScanner platform plus the native pairing-scanner
// initialization channel, so tests can open a scan page.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

const _appChannel = MethodChannel('dsh/app');

class FakeScannerPlatform extends MobileScannerPlatform {
  final captures = StreamController<BarcodeCapture?>.broadcast();
  int starts = 0;

  @override
  Stream<BarcodeCapture?> get barcodesStream => captures.stream;
  @override
  Stream<TorchState> get torchStateStream => const Stream.empty();
  @override
  Stream<double> get zoomScaleStateStream => const Stream.empty();

  @override
  Future<MobileScannerViewAttributes> start(StartOptions options) async {
    starts++;
    return const MobileScannerViewAttributes(
      cameraDirection: CameraFacing.back,
      currentTorchMode: TorchState.off,
      size: Size(640, 480),
    );
  }

  @override
  Widget buildCameraView() => const ColoredBox(color: Colors.black);
  @override
  Future<void> stop() async {}
  @override
  Future<void> dispose() async {}

  @override
  Future<BarcodeCapture?> analyzeImage(String path, {List<BarcodeFormat> formats = const []}) async =>
      BarcodeCapture(barcodes: [const Barcode(rawValue: '')]);
}

/// Opens the scanner without a camera: the platform fake, an answered native
/// initialization, and a mock for the gallery picker.
void useFakeScanner() {
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final original = MobileScannerPlatform.instance;
  final scanner = FakeScannerPlatform();
  MobileScannerPlatform.instance = scanner;
  messenger.setMockMethodCallHandler(_appChannel, (call) async => null);
  messenger.setMockMethodCallHandler(
    const MethodChannel('plugins.flutter.io/image_picker'),
    (call) async => null,
  );
  addTearDown(() {
    MobileScannerPlatform.instance = original;
    messenger.setMockMethodCallHandler(_appChannel, null);
    messenger.setMockMethodCallHandler(const MethodChannel('plugins.flutter.io/image_picker'), null);
    unawaited(scanner.captures.close());
  });
}
