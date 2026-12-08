import React, { useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing, typography } from '../../theme';
import { AppTextInput, Button } from '../../components/ui';
import { authApi } from '../../services/authApi';
import { requestPasswordReset } from '../../utils/forgotPassword';
import type { AuthScreenProps } from '../../navigation/types';

/**
 * Forgot password: the person enters their email and is sent a one-time link (5 minutes) to choose a new password on the web, then comes
 * back and signs in. The answer is the same for every email, so nobody can find out from here whether an account exists.
 */
export function ForgotPasswordScreen({ navigation, route }: AuthScreenProps<'ForgotPassword'>) {
  const [email, setEmail] = useState(route.params?.email ?? '');
  const [sending, setSending] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const send = async () => {
    setEmailError(null);
    setError(null);
    setSending(true);
    try {
      const outcome = await requestPasswordReset(email, authApi.forgotPassword);
      if (outcome.kind === 'sent') setSent(outcome.message);
      else if (outcome.kind === 'invalid') setEmailError(outcome.message);
      else setError(outcome.message);
    } finally {
      setSending(false);
    }
  };

  const backToSignIn = () => navigation.navigate('Login');

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <SafeAreaView edges={['top']} style={styles.flex}>
        <KeyboardAvoidingView style={styles.flex} behavior="padding">
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Pressable onPress={() => navigation.goBack()} style={styles.back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Go back">
              <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
            </Pressable>

            <Text style={styles.title}>Forgot your password?</Text>

            {sent ? (
              <>
                <View style={styles.card} accessibilityRole="alert" testID="forgot-success">
                  <Ionicons name="mail-outline" size={22} color={colors.success} />
                  <Text style={styles.cardText}>{sent}</Text>
                </View>
                <Button label="Back to sign in" onPress={backToSignIn} />
              </>
            ) : (
              <>
                <Text style={styles.subtitle}>Enter the email you sign in with and we'll send you a link to choose a new password.</Text>
                <View style={styles.form}>
                  <AppTextInput
                    label="Email"
                    placeholder="Enter your email"
                    leftIcon="mail-outline"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    textContentType="emailAddress"
                    returnKeyType="send"
                    value={email}
                    onChangeText={(t) => { setEmail(t); setEmailError(null); setError(null); }}
                    onSubmitEditing={send}
                    error={emailError ?? undefined}
                    testID="forgot-email"
                  />
                  <Button label={sending ? 'Sending…' : 'Send reset link'} onPress={send} disabled={sending || email.trim().length === 0} loading={sending} />
                </View>
                {error && <Text style={styles.error} accessibilityRole="alert" testID="forgot-error">{error}</Text>}
                <Pressable onPress={backToSignIn} hitSlop={8} accessibilityRole="button" style={styles.backLink}>
                  <Text style={styles.link}>Back to sign in</Text>
                </Pressable>
              </>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: { padding: spacing.lg, paddingBottom: spacing.xl * 2, gap: spacing.md },
  back: { alignSelf: 'flex-start', paddingVertical: spacing.sm },
  title: { ...typography.h2, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary },
  form: { gap: spacing.md },
  card: { flexDirection: 'row', gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  cardText: { ...typography.body, color: colors.textPrimary, flex: 1 },
  error: { ...typography.caption, color: colors.danger },
  backLink: { alignSelf: 'center', marginTop: spacing.sm },
  link: { ...typography.caption, color: colors.accentBlueFg, fontWeight: '600' },
});
