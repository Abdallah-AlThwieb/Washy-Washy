import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/l10n/strings.dart';
import '../../core/network/api_exception.dart';
import '../../data/repository.dart';

class AddVehicleScreen extends ConsumerStatefulWidget {
  const AddVehicleScreen({super.key});

  @override
  ConsumerState<AddVehicleScreen> createState() => _AddVehicleScreenState();
}

class _AddVehicleScreenState extends ConsumerState<AddVehicleScreen> {
  final _formKey = GlobalKey<FormState>();
  final _plate = TextEditingController();
  final _make = TextEditingController();
  final _model = TextEditingController();
  final _colour = TextEditingController();
  int? _year;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    for (final c in [_plate, _make, _model, _colour]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate() || _saving) return;

    setState(() {
      _saving = true;
      _error = null;
    });

    try {
      await ref.read(repositoryProvider).addVehicle(
            plateNumber: _plate.text,
            make: _make.text,
            model: _model.text,
            color: _colour.text,
            year: _year,
            // Size class is deliberately left to the server, which infers it
            // from make/model. Asking the customer invites everyone to answer
            // "sedan" and quietly underpay for an SUV.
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

    return Scaffold(
      appBar: AppBar(title: Text(s.addVehicle)),
      body: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            TextFormField(
              controller: _plate,
              // Jordanian plates are typed every possible way, including with
              // Arabic-Indic digits; the server normalises them.
              keyboardType: TextInputType.text,
              inputFormatters: [LengthLimitingTextInputFormatter(20)],
              decoration: InputDecoration(
                labelText: s.plateNumber,
                hintText: s.isArabic ? '٢١ - ٤٥٦٧٨' : '21-45678',
              ),
              validator: (v) => (v ?? '').replaceAll(RegExp(r'\D'), '').length < 4
                  ? (s.isArabic ? 'أدخل رقم لوحة صحيح' : 'Enter a valid plate number')
                  : null,
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  child: TextFormField(
                    controller: _make,
                    textCapitalization: TextCapitalization.words,
                    decoration: InputDecoration(
                      labelText: s.isArabic ? 'النوع' : 'Make',
                      hintText: 'Toyota',
                    ),
                    validator: (v) => (v ?? '').trim().isEmpty ? '—' : null,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextFormField(
                    controller: _model,
                    textCapitalization: TextCapitalization.words,
                    decoration: InputDecoration(
                      labelText: s.isArabic ? 'الموديل' : 'Model',
                      hintText: 'Camry',
                    ),
                    validator: (v) => (v ?? '').trim().isEmpty ? '—' : null,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  child: TextFormField(
                    controller: _colour,
                    textCapitalization: TextCapitalization.words,
                    decoration: InputDecoration(
                      labelText: s.colour,
                      hintText: s.isArabic ? 'أبيض' : 'White',
                    ),
                    validator: (v) => (v ?? '').trim().isEmpty ? '—' : null,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: DropdownButtonFormField<int>(
                    initialValue: _year,
                    decoration: InputDecoration(labelText: s.isArabic ? 'السنة' : 'Year'),
                    items: List.generate(
                      30,
                      (i) => DateTime.now().year + 1 - i,
                    ).map((y) => DropdownMenuItem(value: y, child: Text('$y'))).toList(),
                    onChanged: (y) => setState(() => _year = y),
                  ),
                ),
              ],
            ),

            if (_error != null) ...[
              const SizedBox(height: 16),
              Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
            ],

            const SizedBox(height: 28),
            FilledButton(
              onPressed: _saving ? null : _save,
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
    );
  }
}
