import { useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import {
  createNativeCareClient,
  NativeCareError,
  type NativeAppointment,
  type NativeSlot
} from "./native-care-client.js";

function formatWAT(value: string) {
  return (
    new Date(value).toLocaleString("en-NG", {
      timeZone: "Africa/Lagos",
      dateStyle: "medium",
      timeStyle: "short"
    }) + " WAT"
  );
}
export function NativeCareRehearsal({ origin }: { origin: string }) {
  const client = useMemo(() => createNativeCareClient(origin), [origin]);
  const lock = useRef(false),
    [signedIn, setSignedIn] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [evidence, setEvidence] = useState("");
  const [identity, setIdentity] = useState<{ state: string; version: number } | null>(null),
    [consent, setConsent] = useState<boolean | null>(null),
    [slots, setSlots] = useState<NativeSlot[] | null>(null),
    [appointments, setAppointments] = useState<NativeAppointment[] | null>(null);
  const clear = () => {
    setIdentity(null);
    setConsent(null);
    setSlots(null);
    setAppointments(null);
  };
  async function load() {
    const id = await client.identity();
    setIdentity(id);
    setAppointments(await client.appointments());
    if (id.state === "approved") {
      const [s, c] = await Promise.all([client.slots(), client.consent()]);
      setSlots(s);
      setConsent(c.granted);
    } else {
      setSlots(null);
      setConsent(null);
    }
  }
  async function act(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      if (!client.isSignedIn()) {
        setSignedIn(false);
        clear();
      }
      setError(
        e instanceof NativeCareError
          ? e.status === 0
            ? "Local connection or synthetic input unavailable. Check your setup."
            : e.status === 409
              ? "This item changed. Refresh and try again."
              : e.status === 403
                ? "This action is not permitted yet."
                : "Request not accepted. Check your details and try again."
          : "Unable to load local care."
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const button = (label: string, action: () => Promise<void>, secondary = false) => (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      style={[styles.button, secondary && styles.secondary, busy && styles.disabled]}
      onPress={() => void act(action)}
    >
      <Text style={[styles.btnText, secondary && styles.secondaryText]}>{label}</Text>
    </Pressable>
  );
  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={styles.title} accessibilityRole="header">
          NelyoHealth
        </Text>
        <Text style={styles.subtitle}>Local care rehearsal · fictional accounts only</Text>
        <Text style={styles.banner}>
          Connects to the local synthetic backend. No real patient or video data. Your session is
          held only in memory.
        </Text>
        {busy && <ActivityIndicator accessibilityLabel="Request in progress" />}
        {error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {notice && (
          <Text accessibilityRole="alert" style={styles.notice}>
            {notice}
          </Text>
        )}
        {!signedIn ? (
          <View style={styles.card}>
            <Text style={styles.heading}>Sign in to test care</Text>
            <TextInput
              accessibilityLabel="Synthetic email"
              placeholder="Synthetic email ending in .invalid"
              autoCapitalize="none"
              keyboardType="email-address"
              style={styles.input}
              value={email}
              onChangeText={setEmail}
            />
            <TextInput
              accessibilityLabel="Password"
              placeholder="Password"
              secureTextEntry
              style={styles.input}
              value={password}
              onChangeText={setPassword}
            />
            <TextInput
              accessibilityLabel="Authenticator code"
              placeholder="Authenticator code (if enabled)"
              keyboardType="number-pad"
              maxLength={6}
              value={code}
              onChangeText={(v) => setCode(v.replace(/[^0-9]/g, ""))}
              style={styles.input}
            />
            {button("Sign in", async () => {
              await client.signIn(email, password, code || undefined);
              setPassword("");
              setCode("");
              setSignedIn(true);
              await load();
            })}
          </View>
        ) : (
          <>
            {button("Refresh care information", load, true)}
            <View style={styles.card}>
              <Text style={styles.heading}>Identity review</Text>
              <Text>{identity?.state ?? "Checking review status..."}</Text>
              {identity &&
                (identity.state === "not-submitted" || identity.state === "needs-information") && (
                  <>
                    <TextInput
                      accessibilityLabel="Synthetic ID reference"
                      placeholder="SYN-ID-XXXXXXXX"
                      autoCapitalize="characters"
                      maxLength={15}
                      style={styles.input}
                      value={evidence}
                      onChangeText={setEvidence}
                    />
                    {button("Submit synthetic reference", async () => {
                      await client.submitIdentity(evidence, identity.version);
                      setEvidence("");
                      await load();
                    })}
                  </>
                )}
              {identity?.state !== "approved" && (
                <Text>Booking unlocks only after the assigned reviewer approves your fixture.</Text>
              )}
            </View>
            {identity?.state === "approved" && (
              <>
                <View style={styles.card}>
                  <Text style={styles.heading}>Consultation consent</Text>
                  <Text>
                    {consent === null ? "Checking consent" : consent ? "Granted" : "Not granted"}
                  </Text>
                  {consent !== null &&
                    button(
                      consent ? "Withdraw consent" : "Grant consultation consent",
                      async () => {
                        const result = await client.setConsent(consent ? "withdraw" : "grant");
                        setConsent(result.granted);
                      }
                    )}
                </View>
                <View style={styles.card}>
                  <Text style={styles.heading}>Available appointments</Text>
                  {!slots ? (
                    <Text>Loading slots. Refresh to retry.</Text>
                  ) : slots.length === 0 ? (
                    <Text>No available slots.</Text>
                  ) : (
                    slots.map((slot) => (
                      <View key={slot.slotId} style={styles.row}>
                        <Text>{formatWAT(slot.startsAt)}</Text>
                        {button("Book this appointment", async () => {
                          await client.book(slot.slotId);
                          setNotice("Appointment booked. Confirmed by the server.");
                          await load();
                        })}
                      </View>
                    ))
                  )}
                </View>
              </>
            )}
            <View style={styles.card}>
              <Text style={styles.heading}>Your appointments and follow-up</Text>
              {appointments === null ? (
                <Text>Loading appointments. Refresh to retry.</Text>
              ) : appointments.length === 0 ? (
                <Text>No appointments yet.</Text>
              ) : (
                appointments.map((item) => (
                  <View key={item.appointmentId} style={styles.row}>
                    <Text style={styles.heading}>{formatWAT(item.startsAt)}</Text>
                    <Text>{item.status}</Text>
                    {item.visitStatus === "released" && (
                      <>
                        <Text style={styles.heading}>Signed patient summary</Text>
                        <Text>{item.patientSummary}</Text>
                        <Text style={styles.heading}>Next steps</Text>
                        <Text>{item.nextSteps}</Text>
                      </>
                    )}
                  </View>
                ))
              )}
            </View>
            {button(
              "Sign out",
              async () => {
                try {
                  await client.signOut();
                } finally {
                  setSignedIn(false);
                  clear();
                  setEmail("");
                  setPassword("");
                  setCode("");
                }
              },
              true
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f5fbf8" },
  body: { padding: 20, gap: 16 },
  title: { fontSize: 28, fontWeight: "700", color: "#10362f" },
  subtitle: { fontSize: 15, color: "#30544b" },
  banner: { backgroundColor: "#e9f1f0", padding: 12, borderRadius: 10, color: "#264d42" },
  card: {
    backgroundColor: "#fff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#c5d8d0",
    padding: 16,
    gap: 12
  },
  heading: { fontSize: 18, fontWeight: "600", color: "#10362f" },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 8,
    borderColor: "#8aa69a",
    padding: 12,
    color: "#10362f"
  },
  button: {
    padding: 14,
    backgroundColor: "#14665b",
    borderRadius: 10,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center"
  },
  secondary: { backgroundColor: "#e2eee8", borderWidth: 1, borderColor: "#a9c8ba" },
  btnText: { color: "white", fontSize: 16, fontWeight: "600" },
  secondaryText: { color: "#10362f" },
  disabled: { opacity: 0.55 },
  row: { borderTopWidth: 1, borderColor: "#e2e8e5", paddingTop: 12, gap: 8 },
  error: { backgroundColor: "#fff0ed", color: "#8a2c1d", padding: 12 },
  notice: { color: "#1d6941", padding: 12, backgroundColor: "#e6f3e9" }
});
