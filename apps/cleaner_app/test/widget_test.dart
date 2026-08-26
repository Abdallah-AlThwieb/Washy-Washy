import 'package:flutter_test/flutter_test.dart';

void main() {
  test('water budget converts to a usable wash count', () {
    // The van carries 400 L and an average external wash draws ~18 L. The
    // shift screen shows the floor of that, because a partial wash is not a
    // wash the driver can start.
    int washesLeft(int litres) => (litres / 18).floor();

    expect(washesLeft(400), 22);
    expect(washesLeft(40), 2);
    expect(washesLeft(10), 0);
  });
}
