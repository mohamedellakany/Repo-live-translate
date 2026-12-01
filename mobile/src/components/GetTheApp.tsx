import { Image, Platform, Pressable, Text, View } from "react-native";
import { useI18n } from "@/i18n";
import { makeStyles, spacing } from "@/theme";

/** Store listings. */
export const STORE_LINKS = {
  googlePlay: "https://play.google.com/store/apps/details?id=com.lisancast.app",
  appStore: "https://apps.apple.com/app/lisancast-live-translation/id6841283026",
} as const;

// Official store badges (their artwork must be used as-is). Google's comes in the app's two languages; Apple's is the
// English "Download on the App Store" badge from developer.apple.com, served from public/badges (website only).
const PLAY_BADGE = {
  en: require("../../assets/badges/google-play-en.png"),
  ar: require("../../assets/badges/google-play-ar.png"),
};
const APP_STORE_BADGE = { uri: "/badges/app-store.svg" };
const TEXT = {
  en: {
    cardTitle: "Get the LisanCast app",
    cardText: "Faster, works in the background, and always one tap away.",
    footer: "Get the app",
    playAlt: "Get it on Google Play",
    appStoreAlt: "Download on the App Store",
  },
  ar: {
    cardTitle: "حمّل تطبيق لسان كاست",
    cardText: "أسرع، ويعمل في الخلفية، ودائماً على بُعد لمسة واحدة.",
    footer: "حمّل التطبيق",
    playAlt: "احصل عليه من Google Play",
    appStoreAlt: "حمّله من App Store",
  },
};

const isAndroidBrowser = () => Platform.OS === "web" && typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
// iPadOS Safari reports itself as a Mac; a touch screen tells them apart.
const isIosBrowser = () =>
  Platform.OS === "web" &&
  typeof navigator !== "undefined" &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

function open(url: string) {
  if (typeof window !== "undefined") window.open(url, "_blank", "noopener");
}

function PlayBadge({ height }: { height: number }) {
  const { lang } = useI18n();
  const t = TEXT[lang] ?? TEXT.en;
  // Google's PNG has transparent padding around the badge; Apple's SVG doesn't, so it's drawn a little smaller to match.
  return (
    <Pressable onPress={() => open(STORE_LINKS.googlePlay)} accessibilityRole="link" accessibilityLabel={t.playAlt}>
      <Image source={PLAY_BADGE[lang] ?? PLAY_BADGE.en} style={{ height, width: (height * 646) / 250 }} resizeMode="contain" />
    </Pressable>
  );
}

function AppStoreBadge({ height }: { height: number }) {
  const { lang } = useI18n();
  const t = TEXT[lang] ?? TEXT.en;
  const h = height * 0.74;
  return (
    <Pressable
      onPress={() => open(STORE_LINKS.appStore)}
      accessibilityRole="link"
      accessibilityLabel={t.appStoreAlt}
      style={{ height, justifyContent: "center" }}
    >
      <Image source={APP_STORE_BADGE} style={{ height: h, width: (h * 119.66407) / 40 }} resizeMode="contain" />
    </Pressable>
  );
}

/**
 * Website only (the phone apps never show it).
 * - Android browsers: a card with the Google Play badge (shown instead of the "install the website" card).
 * - iPhone/iPad browsers: the same card with the App Store badge.
 * - Computers: a small "Get the app" row with both badges, for people who'll use LisanCast on their phone.
 */
export function GetTheApp({ variant }: { variant: "card" | "footer" }) {
  const styles = useStyles();
  const { lang } = useI18n();
  const t = TEXT[lang] ?? TEXT.en;
  if (Platform.OS !== "web") return null;

  if (variant === "card") {
    const android = isAndroidBrowser();
    if (!android && !isIosBrowser()) return null;
    return (
      <View style={styles.card}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title}>{t.cardTitle}</Text>
          <Text style={styles.text}>{t.cardText}</Text>
        </View>
        {android ? <PlayBadge height={52} /> : <AppStoreBadge height={52} />}
      </View>
    );
  }
  // Footer: computers only (phones get the card).
  if (isAndroidBrowser() || isIosBrowser()) return null;
  return (
    <View style={styles.footer}>
      <Text style={styles.footerText}>{t.footer}</Text>
      <View style={styles.badges}>
        <AppStoreBadge height={44} />
        <PlayBadge height={44} />
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  title: { color: colors.text, fontSize: 15, fontWeight: "700" },
  text: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  footer: { alignItems: "center", gap: spacing.xs, paddingTop: spacing.md },
  footerText: { color: colors.textDim, fontSize: 13 },
  badges: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap", justifyContent: "center" },
}));
