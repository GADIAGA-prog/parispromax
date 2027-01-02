import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';

import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import LoginScreen from '../screens/LoginScreen';
import AgeGateScreen from '../screens/AgeGateScreen';
import OnboardingScreen from '../screens/OnboardingScreen';
import HomeScreen from '../screens/HomeScreen';
import QuintePlusScreen from '../screens/QuintePlusScreen';
import DailyPublicationScreen from '../screens/DailyPublicationScreen';
import RaceDetailScreen from '../screens/RaceDetailScreen';
import PaywallScreen from '../screens/PaywallScreen';
import HistoryScreen from '../screens/HistoryScreen';
import ProfileScreen from '../screens/ProfileScreen';
import { COLORS } from '../theme/colors';

const navTheme = {
  ...DefaultTheme,
  dark: false,
  colors: {
    ...DefaultTheme.colors,
    background: COLORS.background,
    card: COLORS.surface,
    text: COLORS.text,
    border: COLORS.border,
    primary: COLORS.accent,
    notification: COLORS.accent,
  },
};

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

function MainTabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarLabel: ({'Courses du jour':'Accueil','Abonnements':'Offres','Pronostics':'Pronos'})[route.name] || route.name,
        tabBarLabelStyle:{fontSize:11,fontWeight:'700'},
        tabBarActiveTintColor: '#c4fa47',
        tabBarInactiveTintColor: '#b8c8df',
        tabBarStyle: {
          backgroundColor: '#07152c',
          borderTopColor: COLORS.border,
        },
        tabBarIcon: ({ color, size }) => {
          const icons = {
            'Courses du jour': 'home',
            'Résultats': 'trophy',
            'Pronostics': 'grid',
            'Abonnements': 'diamond',
            'Compte': 'person-circle',
          };
          return <Ionicons name={icons[route.name]} size={size} color={color} />;
        },
      })}
    >
      <Tab.Screen name="Courses du jour" component={HomeScreen} />
      <Tab.Screen name="Pronostics" component={DailyPublicationScreen} />
      <Tab.Screen name="Résultats" component={HistoryScreen} />
      <Tab.Screen name="Abonnements" component={PaywallScreen} />
      <Tab.Screen name="Compte" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

export default function RootNavigator() {
  const { isLoggedIn, loading } = useAuth();
  const { adultVerified, onboarded, loading: settingsLoading } = useSettings();

  if (loading || settingsLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: COLORS.background, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color={COLORS.accent} />
      </View>
    );
  }

  return (
    <NavigationContainer theme={navTheme}>
      <Stack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: '#07152c' },
          headerTintColor: COLORS.white,
          headerTitleStyle: { fontWeight: '900' },
          contentStyle: { backgroundColor: COLORS.background },
        }}
      >
        {!adultVerified ? (
          <Stack.Screen name="AgeGate" component={AgeGateScreen} options={{ headerShown: false }} />
        ) : !onboarded ? (
          <Stack.Screen name="Onboarding" component={OnboardingScreen} options={{ headerShown: false }} />
        ) : !isLoggedIn ? (
          <Stack.Screen
            name="Login"
            component={LoginScreen}
            options={{ headerShown: false }}
          />
        ) : (
          <>
            <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
            <Stack.Screen
              name="RaceDetail"
              component={RaceDetailScreen}
              options={{ title: 'Détail de la course' }}
            />
            <Stack.Screen
              name="Nationale"
              component={QuintePlusScreen}
              options={{ title: 'Course nationale' }}
            />
            <Stack.Screen
              name="PublicationDuJour"
              component={DailyPublicationScreen}
              options={{ title: 'Publication du jour' }}
            />
            <Stack.Screen
              name="Paywall"
              component={PaywallScreen}
              options={{ title: 'Abonnement VIP', presentation: 'modal' }}
            />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
