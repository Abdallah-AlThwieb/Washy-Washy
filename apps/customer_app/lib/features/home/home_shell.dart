import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../app.dart';
import '../../core/config/app_config.dart';
import '../../core/l10n/strings.dart';
import '../../core/theme/app_theme.dart';
import '../../data/models.dart';
import '../../data/repository.dart';
import '../auth/auth_controller.dart';

/// The app's home. Three tabs: book, bookings, account.
class HomeShell extends ConsumerStatefulWidget {
  const HomeShell({super.key});

  @override
  ConsumerState<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends ConsumerState<HomeShell> {
  int _tab = 0;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);

    return Scaffold(
      body: IndexedStack(
        index: _tab,
        children: const [_BookTab(), _BookingsTab(), _AccountTab()],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (index) => setState(() => _tab = index),
        destinations: [
          NavigationDestination(
            icon: const Icon(Icons.local_car_wash_outlined),
            selectedIcon: const Icon(Icons.local_car_wash),
            label: s.bookAWash,
          ),
          NavigationDestination(
            icon: const Icon(Icons.receipt_long_outlined),
            selectedIcon: const Icon(Icons.receipt_long),
            label: s.myBookings,
          ),
          NavigationDestination(
            icon: const Icon(Icons.person_outline),
            selectedIcon: const Icon(Icons.person),
            label: s.isArabic ? 'حسابي' : 'Account',
          ),
        ],
      ),
    );
  }
}

// ── Book tab ────────────────────────────────────────────────────────────────

class _BookTab extends ConsumerWidget {
  const _BookTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final auth = ref.watch(authControllerProvider).valueOrNull;

    return SafeArea(
      child: RefreshIndicator(
        onRefresh: () => ref.read(authControllerProvider.notifier).refreshProfile(),
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text(
              s.isArabic
                  ? 'أهلاً${auth?.fullName != null ? ' ${auth!.fullName}' : ''}'
                  : 'Hello${auth?.fullName != null ? ', ${auth!.fullName}' : ''}',
              style: theme.textTheme.headlineMedium,
            ),
            const SizedBox(height: 4),
            Text(
              s.tagline,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.68),
              ),
            ),
            const SizedBox(height: 24),

            // The night shift is the hero card, not a menu item.
            _NightHeroCard(onTap: () => context.push('/book')),
            const SizedBox(height: 14),

            Row(
              children: [
                Expanded(
                  child: _ActionCard(
                    icon: Icons.local_car_wash_outlined,
                    title: s.oneTimeWash,
                    subtitle: s.isArabic ? 'احجز غسلة واحدة' : 'Book a single wash',
                    onTap: () => context.push('/book'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: _ActionCard(
                    icon: Icons.calendar_month_outlined,
                    title: s.monthlyPlan,
                    subtitle: s.isArabic ? 'وفّر حتى ١٥٪' : 'Save up to 15%',
                    accent: AppTheme.goldOn(Theme.of(context).brightness),
                    onTap: () => context.push('/plans'),
                  ),
                ),
              ],
            ),

            const SizedBox(height: 24),
            const _ActiveBookingStrip(),
          ],
        ),
      ),
    );
  }
}

class _NightHeroCard extends StatelessWidget {
  const _NightHeroCard({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppTheme.radius),
        child: Container(
          padding: const EdgeInsets.all(20),
          // Espresso in both themes: the night panel is a window onto the night
          // shift, so it stays dark even when the app around it is on tile.
          // Flat, not a gradient — the identity is matte.
          decoration: BoxDecoration(
            color: AppTheme.surfaceDark,
            borderRadius: BorderRadius.circular(AppTheme.radius),
            border: Border.all(color: AppTheme.gold),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: AppTheme.goldLit,
                      borderRadius: BorderRadius.circular(AppTheme.radius),
                    ),
                    child: Text(
                      s.nightBadge,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: AppTheme.espresso,
                        fontWeight: FontWeight.w700,
                        fontSize: 11,
                      ),
                    ),
                  ),
                  const Spacer(),
                  const Icon(Icons.bedtime_outlined, color: AppTheme.goldLit, size: 26),
                ],
              ),
              const SizedBox(height: 14),
              Text(
                s.nightRange,
                style: theme.textTheme.headlineSmall?.copyWith(color: AppTheme.darkText),
              ),
              const SizedBox(height: 6),
              Text(
                s.nightPitch,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: AppTheme.slate,
                ),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  Text(
                    s.bookAWash,
                    style: theme.textTheme.labelLarge?.copyWith(color: AppTheme.goldLit),
                  ),
                  const SizedBox(width: 6),
                  const Icon(Icons.arrow_forward, size: 18, color: AppTheme.goldLit),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ActionCard extends StatelessWidget {
  const _ActionCard({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
    this.accent,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;
  final Color? accent;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colour = accent ?? theme.colorScheme.primary;

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppTheme.radius),
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: theme.colorScheme.surfaceContainerHighest,
            borderRadius: BorderRadius.circular(AppTheme.radius),
            border: Border.all(color: theme.colorScheme.outline.withValues(alpha: 0.6)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, color: colour, size: 26),
              const SizedBox(height: 12),
              Text(title, style: theme.textTheme.titleMedium),
              const SizedBox(height: 3),
              Text(
                subtitle,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.68),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Shows the live job, if any, so the user never has to hunt for it.
class _ActiveBookingStrip extends ConsumerWidget {
  const _ActiveBookingStrip();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);

    return FutureBuilder<List<Booking>>(
      future: ref.read(repositoryProvider).myBookings(
        statuses: const ['SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS'],
      ),
      builder: (context, snapshot) {
        final bookings = snapshot.data ?? const <Booking>[];
        if (bookings.isEmpty) return const SizedBox.shrink();

        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(s.upcoming, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 12),
            ...bookings.take(2).map(
                  (b) => Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: _BookingTile(booking: b),
                  ),
                ),
          ],
        );
      },
    );
  }
}

// ── Bookings tab ────────────────────────────────────────────────────────────

class _BookingsTab extends ConsumerWidget {
  const _BookingsTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);

    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: Text(s.myBookings),
          bottom: TabBar(tabs: [Tab(text: s.upcoming), Tab(text: s.past)]),
        ),
        body: const TabBarView(
          children: [
            _BookingList(statuses: [
              'SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'EN_ROUTE',
              'ARRIVED', 'IN_PROGRESS', 'PENDING_PAYMENT', 'DRAFT',
            ]),
            _BookingList(statuses: [
              'COMPLETED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_OPS',
              'FAILED_UNREACHABLE', 'EXPIRED',
            ]),
          ],
        ),
      ),
    );
  }
}

class _BookingList extends ConsumerWidget {
  const _BookingList({required this.statuses});
  final List<String> statuses;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);

    return FutureBuilder<List<Booking>>(
      future: ref.read(repositoryProvider).myBookings(statuses: statuses),
      builder: (context, snapshot) {
        if (!snapshot.hasData) return const Center(child: CircularProgressIndicator());
        final bookings = snapshot.data!;
        if (bookings.isEmpty) {
          return Center(child: Text(s.noBookings, style: Theme.of(context).textTheme.bodyMedium));
        }
        return ListView.separated(
          padding: const EdgeInsets.all(20),
          itemCount: bookings.length,
          separatorBuilder: (_, __) => const SizedBox(height: 10),
          itemBuilder: (_, i) => _BookingTile(booking: bookings[i]),
        );
      },
    );
  }
}

class _BookingTile extends StatelessWidget {
  const _BookingTile({required this.booking});
  final Booking booking;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final isNight = booking.window.isNight;
    final accent = isNight ? AppTheme.nightAccent : theme.colorScheme.primary;

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: () => context.push(
          booking.status.isTrackable
              ? '/track/${booking.trackingToken}'
              : '/bookings/${booking.id}',
        ),
        borderRadius: BorderRadius.circular(AppTheme.radius),
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: theme.colorScheme.surfaceContainerHighest,
            borderRadius: BorderRadius.circular(AppTheme.radius),
            border: Border.all(color: theme.colorScheme.outline.withValues(alpha: 0.6)),
          ),
          child: Row(
            children: [
              Container(
                width: 46,
                height: 46,
                decoration: BoxDecoration(
                  color: accent.withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(AppTheme.radius),
                ),
                child: Icon(booking.window.icon, color: accent, size: 22),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(booking.carLabel, style: theme.textTheme.titleMedium),
                    const SizedBox(height: 3),
                    Text(
                      DateFormat('EEE d MMM', s.isArabic ? 'ar' : 'en')
                          .format(booking.scheduledStart.toLocal()),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurface.withValues(alpha: 0.68),
                      ),
                    ),
                  ],
                ),
              ),
              _StatusChip(status: booking.status),
            ],
          ),
        ),
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.status});
  final BookingStatus status;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    // Gold marks what is happening *now*, olive what is done, amber what needs
    // the customer, and a plain neutral what is merely booked. Both accents are
    // resolved against the current brightness because no single gold is legible
    // on tile and espresso alike.
    final live = AppTheme.goldOn(theme.brightness);
    final booked = AppTheme.neutralOn(theme.brightness);

    final (label, colour) = switch (status) {
      BookingStatus.completed => (s.washComplete, AppTheme.success),
      BookingStatus.enRoute => (s.cleanerOnTheWay, live),
      BookingStatus.arrived => (s.cleanerArrived, live),
      BookingStatus.inProgress => (s.washInProgress, live),
      BookingStatus.scheduled => (s.isArabic ? 'مؤكد' : 'Confirmed', booked),
      BookingStatus.dispatching => (s.isArabic ? 'جاري التعيين' : 'Finding a van', AppTheme.warning),
      BookingStatus.assigned => (s.isArabic ? 'تم التعيين' : 'Assigned', booked),
      BookingStatus.draft ||
      BookingStatus.pendingPayment =>
        (s.isArabic ? 'بانتظار الدفع' : 'Unpaid', AppTheme.warning),
      _ => (s.isArabic ? 'منتهٍ' : 'Closed', theme.colorScheme.outline),
    };

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: colour.withValues(alpha: 0.16),
        borderRadius: BorderRadius.circular(AppTheme.radius),
      ),
      child: Text(
        label,
        style: theme.textTheme.bodySmall?.copyWith(color: colour, fontWeight: FontWeight.w600),
      ),
    );
  }
}

// ── Account tab ─────────────────────────────────────────────────────────────

class _AccountTab extends ConsumerWidget {
  const _AccountTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final auth = ref.watch(authControllerProvider).valueOrNull;

    return SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Text(auth?.fullName ?? (auth?.phone ?? ''), style: theme.textTheme.headlineSmall),
          const SizedBox(height: 20),

          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              color: theme.colorScheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(AppTheme.radius),
            ),
            child: Row(
              children: [
                Icon(Icons.account_balance_wallet_outlined, color: theme.colorScheme.primary),
                const SizedBox(width: 14),
                Expanded(child: Text(s.wallet, style: theme.textTheme.titleMedium)),
                Text(
                  formatFils(auth?.walletBalanceFils ?? 0, arabic: s.isArabic),
                  style: theme.textTheme.titleMedium?.copyWith(color: theme.colorScheme.primary),
                ),
              ],
            ),
          ),
          const SizedBox(height: 20),

          ListTile(
            leading: const Icon(Icons.directions_car_outlined),
            title: Text(s.isArabic ? 'سياراتي' : 'My vehicles'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push('/vehicles/add'),
          ),
          ListTile(
            leading: const Icon(Icons.location_on_outlined),
            title: Text(s.isArabic ? 'عناويني' : 'My addresses'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push('/locations/pin'),
          ),
          ListTile(
            leading: const Icon(Icons.calendar_month_outlined),
            title: Text(s.plans),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push('/plans'),
          ),

          const Divider(height: 32),

          ListTile(
            leading: const Icon(Icons.language),
            title: Text(s.isArabic ? 'اللغة' : 'Language'),
            trailing: SegmentedButton<String>(
              segments: const [
                ButtonSegment(value: 'ar', label: Text('عربي')),
                ButtonSegment(value: 'en', label: Text('EN')),
              ],
              selected: {s.locale},
              onSelectionChanged: (selection) async {
                final value = selection.first;
                await AppConfig.setLocale(value);
                ref.read(localeProvider.notifier).state = Locale(value);
              },
            ),
          ),
          ListTile(
            leading: const Icon(Icons.dark_mode_outlined),
            title: Text(s.isArabic ? 'المظهر الداكن' : 'Dark mode'),
            trailing: Switch.adaptive(
              value: ref.watch(themeModeProvider) == ThemeMode.dark,
              onChanged: (dark) => ref.read(themeModeProvider.notifier).state =
                  dark ? ThemeMode.dark : ThemeMode.light,
            ),
          ),

          const Divider(height: 32),

          ListTile(
            leading: Icon(Icons.logout, color: theme.colorScheme.error),
            title: Text(
              s.isArabic ? 'تسجيل الخروج' : 'Sign out',
              style: TextStyle(color: theme.colorScheme.error),
            ),
            onTap: () => ref.read(authControllerProvider.notifier).signOut(),
          ),
        ],
      ),
    );
  }
}
