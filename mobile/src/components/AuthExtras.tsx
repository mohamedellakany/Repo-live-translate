import { router } from "expo-router";
import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { useAuth } from "@/auth/AuthProvider";
import { useI18n } from "@/i18n";
import type { AppleCredential, SocialProvider, SocialResult } from "@/lib/api";
import { routeAfterAuth } from "@/lib/postAuth";
import { useServerConfig } from "@/lib/serverConfig";
import { makeStyles, spacing } from "@/theme";
import { AppleSignInButton, useAppleSignInAvailable } from "./AppleSignInButton";
import { GoogleSignInButton, googleSignInConfigured } from "./GoogleSignInButton";
import { Banner } from "./ui";

/**
 * "Continue with Apple" (iPhone) and "Continue with Google" + divider, each shown only when this build/device and
 * the server support it. Apple comes first: App Store rules require it to be at least as prominent as Google.
 */
export function SocialAuthSection({ next }: { next?: string }) {
  const styles = useStyles();
  const { t } = useI18n();
  const { signInWithGoogle, signInWithApple } = useAuth();
  const { features, appleWebClientId } = useServerConfig();
  const appleAvailable = useAppleSignInAvailable();
  const [error, setError] = useState<string | null>(null);
  // The website and the iPhone app each have their own Apple setting on the server.
  const showApple = Platform.OS === "web" ? !!features.appleWebSignIn : appleAvailable && !!features.appleSignIn;
  const showGoogle = googleSignInConfigured && features.googleSignIn;
  if (!showApple && !showGoogle) return null;

  const finish = (res: SocialResult, provider: SocialProvider) => {
    if ("needsProfile" in res) {
      router.push({
        pathname: "/complete-profile",
        params: {
          signupToken: res.signupToken,
          email: res.profile.email,
          displayName: res.profile.displayName,
          suggestedUsername: res.profile.suggestedUsername,
          provider,
          next: next ?? "",
        },
      });
    } else {
      routeAfterAuth(res.user, next);
    }
  };

  const attempt = async (provider: SocialProvider, signIn: () => Promise<SocialResult>) => {
    setError(null);
    try {
      finish(await signIn(), provider);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const onGoogle = (idToken: string) => attempt("google", () => signInWithGoogle(idToken));
  const onApple = (credential: AppleCredential) => attempt("apple", () => signInWithApple(credential));

  return (
    <View style={{ gap: spacing.md }}>
      {error && <Banner tone="error" text={error} />}
      {showApple && <AppleSignInButton onCredential={onApple} onError={setError} webClientId={appleWebClientId} />}
      {showGoogle && <GoogleSignInButton onCredential={onGoogle} onError={setError} />}
      <View style={styles.divider}>
        <View style={styles.line} />
        <Text style={styles.or}>{t("common.or")}</Text>
        <View style={styles.line} />
      </View>
    </View>
  );
}

/** "By continuing you agree to our Terms and Privacy Policy" with tappable links. */
export function LegalNotice() {
  const styles = useStyles();
  const { t } = useI18n();
  const [before, rest = ""] = t("auth.agree").split("{terms}");
  const [middle, after = ""] = rest.split("{privacy}");
  return (
    <Text style={styles.legal}>
      {before}
      <Text style={styles.link} onPress={() => router.push("/terms")}>
        {t("auth.termsLink")}
      </Text>
      {middle}
      <Text style={styles.link} onPress={() => router.push("/privacy")}>
        {t("auth.privacyLink")}
      </Text>
      {after}
    </Text>
  );
}

const useStyles = makeStyles((colors) => ({
  divider: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  line: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  or: { color: colors.textDim, fontSize: 13 },
  legal: { color: colors.textDim, fontSize: 13, textAlign: "center", lineHeight: 19 },
  link: { color: colors.primary, fontWeight: "600" },
}));
