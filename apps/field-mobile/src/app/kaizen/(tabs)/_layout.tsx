import { Tabs } from 'expo-router';
import { Text } from 'react-native';
import { HeaderTitle, tabIcon } from '../../../components/ui';
import { KAIZEN_STRINGS } from '../../../lib/kaizen-strings';
import { useLanguage } from '../../../lib/language-provider';
import { useSession } from '../../../lib/session';
import { tabBarStyle, useTheme } from '../../../lib/theme';

/**
 * Kaizen's tabs (plans/kaizen-module.md §4.2), a group of its own beside 5S's `(tabs)` so
 * neither module's bar knows about the other. A Zone Leader (`kaizen:create`) gets
 * Overview · New Kaizen · History. Everyone else who reads Kaizens — a Coordinator, a
 * Consultant, the Super Admin — gets Overview · Kaizens · Analysis, and a Coordinator also
 * New Kaizen (R-88; their own are on Kaizens) and My Unit (the 5S screen itself). A tab a role does not get is `href: null`, as in 5S. The
 * bar is 5S's: tile-2 ground, a 2px ink rule, the current item in ink, and `TAB_ICON`'s
 * symbols, so Overview, History and My Unit look the same in both modules.
 */
export default function KaizenTabsLayout() {
  const theme = useTheme();
  const { can, scope } = useSession();
  const { language } = useLanguage();
  const t = KAIZEN_STRINGS[language];
  const author = can('kaizen', 'create');
  // R-85, R-88, R-95: a Super Admin, a Coordinator and a Consultant record Kaizens too, and
  // still read their Units' Kaizens and the analysis.
  const reader = !author || can('kaizen', 'review') || scope?.role === 'CONSULTANT';
  const shownTo = (show: boolean) => (show ? {} : { href: null });
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.color.ground },
        headerTintColor: theme.color.ink,
        headerTitle: ({ children }) => <HeaderTitle>{children}</HeaderTitle>,
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: theme.color.ground },
        tabBarStyle: tabBarStyle(theme),
        // Selected is maroon and bold — weight as well as colour, as on the 5S bar.
        tabBarLabel: ({ children, color, focused }) => (
          <Text numberOfLines={1} style={{ color, fontSize: 11, fontFamily: focused ? theme.family.bold : theme.family.medium }}>
            {children}
          </Text>
        ),
        tabBarActiveTintColor: theme.color.primaryInk,
        tabBarInactiveTintColor: theme.color.muted,
      }}
    >
      <Tabs.Screen name="overview" options={{ title: t.overview, tabBarIcon: tabIcon('overview') }} />
      <Tabs.Screen name="new" options={{ title: t.newKaizen, tabBarIcon: tabIcon('newKaizen'), ...shownTo(author) }} />
      <Tabs.Screen name="history" options={{ title: t.history, tabBarIcon: tabIcon('history'), ...shownTo(author && scope?.role !== 'COORDINATOR' && scope?.role !== 'CONSULTANT') }} />
      <Tabs.Screen name="kaizens" options={{ title: t.kaizens, tabBarIcon: tabIcon('kaizens'), ...shownTo(reader) }} />
      <Tabs.Screen name="my-unit" options={{ title: t.myUnit, tabBarIcon: tabIcon('units'), ...shownTo(scope?.role === 'COORDINATOR') }} />
      <Tabs.Screen name="analysis" options={{ title: t.analysis, tabBarIcon: tabIcon('analysis'), ...shownTo(reader) }} />
      {/* Opened by the initials in the top-left corner, never a tab: it keeps Kaizen's bar. */}
      <Tabs.Screen name="profile" options={{ title: t.profile, href: null }} />
    </Tabs>
  );
}
