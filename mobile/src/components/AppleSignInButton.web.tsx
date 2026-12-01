import { useEffect, useEffectEvent, useRef, useState } from "react";
import { View } from "react-native";
import { useI18n } from "@/i18n";
import type { AppleCredential } from "@/lib/api";

/**
 * Website: Apple's own JS SDK. It opens Apple's sign-in in a popup, so the page stays put. Apple checks the page
 * address (it must be the registered https domain), so this only works on the deployed site, not on localhost.
 */
const SDK_URL = "https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js";
const BUTTON_ID = "lisancast-apple-signin";

interface AppleIdSdk {
  auth: {
    init(options: Record<string, unknown>): void;
    renderButton(options: Record<string, unknown>): void;
  };
}
interface AppleIdEvent {
  authorization?: { code?: string; id_token?: string };
  /** Only on a first sign-in: Apple sends the name (and email) once. Sometimes it arrives as a JSON string. */
  user?: string | { name?: { firstName?: string; lastName?: string } };
  error?: string;
}

let sdkPromise: Promise<void> | null = null;
function loadAppleSdk(): Promise<void> {
  sdkPromise ??= new Promise((resolve, reject) => {
    if ((window as unknown as { AppleID?: AppleIdSdk }).AppleID) return resolve();
    const s = document.createElement("script");
    s.src = SDK_URL;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      sdkPromise = null;
      reject(new Error("Couldn't load Apple sign-in"));
    };
    document.head.appendChild(s);
  });
  return sdkPromise;
}

/** Apple's sign-in needs no extra setup on the website, so it's available whenever the server offers it. */
export const useAppleSignInAvailable = () => true;

/** Turns Apple's event into the credential the server expects. */
function credentialFrom(detail: AppleIdEvent): AppleCredential | null {
  const identityToken = detail.authorization?.id_token;
  if (!identityToken) return null;
  let user = detail.user;
  if (typeof user === "string") {
    try {
      user = JSON.parse(user) as typeof user;
    } catch {
      user = undefined;
    }
  }
  const n = typeof user === "object" ? user.name : undefined;
  const name = [n?.firstName, n?.lastName].filter(Boolean).join(" ").trim();
  return {
    identityToken,
    authorizationCode: detail.authorization?.code ?? null,
    name: name || null,
    redirectUri: window.location.origin,
  };
}

export function AppleSignInButton({
  onCredential,
  onError,
  webClientId,
}: {
  onCredential: (credential: AppleCredential) => void;
  onError: (message: string) => void;
  /** The website's Services ID, from the server. */
  webClientId?: string | null;
}) {
  const { t } = useI18n();
  const container = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const handleSuccess = useEffectEvent((detail: AppleIdEvent) => {
    const credential = credentialFrom(detail);
    if (credential) onCredential(credential);
    else onError(t("auth.appleFailed"));
  });
  const handleFailure = useEffectEvent((detail: AppleIdEvent) => {
    // Closing the popup isn't an error worth showing.
    if (detail?.error === "popup_closed_by_user") return;
    onError(t("auth.appleFailed"));
  });
  const handleLoadError = useEffectEvent(() => onError(t("auth.appleFailed")));

  useEffect(() => {
    if (!webClientId || !width) return;
    let cancelled = false;
    const onSuccess = (e: Event) => handleSuccess((e as CustomEvent<AppleIdEvent>).detail);
    const onFailure = (e: Event) => handleFailure((e as CustomEvent<AppleIdEvent>).detail);
    document.addEventListener("AppleIDSignInOnSuccess", onSuccess);
    document.addEventListener("AppleIDSignInOnFailure", onFailure);

    loadAppleSdk()
      .then(() => {
        if (cancelled || !container.current) return;
        const AppleID = (window as unknown as { AppleID: AppleIdSdk }).AppleID;
        AppleID.auth.init({
          clientId: webClientId,
          scope: "name email",
          redirectURI: window.location.origin,
          usePopup: true,
        });
        container.current.innerHTML = "";
        container.current.id = BUTTON_ID;
        AppleID.auth.renderButton({
          id: BUTTON_ID,
          color: "black",
          border: true,
          type: "continue",
          width: Math.min(400, Math.round(width)),
          height: 48,
          borderRadius: 24,
        });
      })
      .catch(() => {
        if (!cancelled) handleLoadError();
      });

    return () => {
      cancelled = true;
      document.removeEventListener("AppleIDSignInOnSuccess", onSuccess);
      document.removeEventListener("AppleIDSignInOnFailure", onFailure);
    };
  }, [webClientId, width]);

  if (!webClientId) return null;
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ alignItems: "center", minHeight: 48 }}>
      <div ref={container} />
    </View>
  );
}
