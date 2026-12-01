import { useEffect, useState } from "react";
import { Platform, StyleSheet } from "react-native";
import { useI18n } from "@/i18n";
import type { AppleCredential } from "@/lib/api";

type AppleAuth = typeof import("expo-apple-authentication");

/**
 * The native module, or null where there isn't one (Android, or a development build made before it was added).
 * Loaded lazily and defensively so those builds still run, like Google sign-in.
 */
function loadModule(): AppleAuth | null {
  if (Platform.OS !== "ios") return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native module
    return require("expo-apple-authentication") as AppleAuth;
  } catch {
    return null;
  }
}
const apple = loadModule();

/** Whether this device can show the Sign in with Apple sheet (iPhone/iPad on iOS 13+). Always false elsewhere. */
export function useAppleSignInAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let alive = true;
    apple
      ?.isAvailableAsync()
      .then((ok) => alive && setAvailable(ok))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return available;
}

/**
 * Apple's own "Continue with Apple" button. Apple's rules require the system button (its look can't be restyled,
 * only the color scheme and corner radius), and it must be at least as prominent as the other sign-in options.
 */
/** `webClientId` is only used by the website version (AppleSignInButton.web.tsx); it's accepted here so both match. */
export function AppleSignInButton({
  onCredential,
  onError,
}: {
  onCredential: (credential: AppleCredential) => void;
  onError: (message: string) => void;
  webClientId?: string | null;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  if (!apple) return null;

  const press = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const cred = await apple.signInAsync({
        requestedScopes: [apple.AppleAuthenticationScope.FULL_NAME, apple.AppleAuthenticationScope.EMAIL],
      });
      if (!cred.identityToken) throw new Error("Apple sent no identity token");
      const name = [cred.fullName?.givenName, cred.fullName?.familyName].filter(Boolean).join(" ").trim();
      onCredential({ identityToken: cred.identityToken, authorizationCode: cred.authorizationCode, name: name || null });
    } catch (err) {
      if ((err as { code?: string }).code !== "ERR_REQUEST_CANCELED") onError(t("auth.appleFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <apple.AppleAuthenticationButton
      buttonType={apple.AppleAuthenticationButtonType.CONTINUE}
      // White like the Google button; the outline keeps it visible on the light theme.
      buttonStyle={apple.AppleAuthenticationButtonStyle.WHITE_OUTLINE}
      cornerRadius={24}
      style={[styles.button, busy && { opacity: 0.6 }]}
      onPress={press}
    />
  );
}

const styles = StyleSheet.create({
  button: { width: "100%", height: 48 },
});
