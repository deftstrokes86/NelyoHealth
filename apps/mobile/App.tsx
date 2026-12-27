import { NativeCareRehearsal } from "./src/native-care-rehearsal.js";
import { nativeRehearsalOrigin } from "./src/native-care-client.js";
import { PatientApp } from "./src/patient-app.js";
import { SafeAreaView, StyleSheet, Text, View } from "react-native";

export default function App() {
  if (__DEV__ && process.env.EXPO_PUBLIC_NELYO_NATIVE_REHEARSAL === "1") {
    const origin = nativeRehearsalOrigin(process.env.EXPO_PUBLIC_NELYO_NATIVE_API_ORIGIN);
    if (origin) return <NativeCareRehearsal origin={origin} />;
  }
  if (
    __DEV__ &&
    (process.env.EXPO_PUBLIC_NELYO_LOCAL_PATIENT_APP === "1" ||
      process.env.EXPO_PUBLIC_NELYO_PATIENT_UI_PREVIEW === "1")
  )
    return <PatientApp />;
  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <Text accessibilityRole="header" style={styles.heading}>
          NelyoHealth Mobile Shell
        </Text>
        <Text style={styles.body}>
          Synthetic-only empty Expo shell for P02-ISS-013. No native feature parity claim.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#f5fbf8"
  },
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
    gap: 12
  },
  heading: {
    fontSize: 24,
    fontWeight: "700",
    color: "#10362f",
    textAlign: "center"
  },
  body: {
    fontSize: 16,
    lineHeight: 22,
    color: "#2e4e48",
    textAlign: "center"
  }
});
