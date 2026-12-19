import { useEffect, useState } from "react";
import { BackHandler, Platform } from "react-native";
import {
  patientDestination,popPatientDestination,pushPatientDestination,startPatientHistory,
  type PatientDestination
} from "./patient-preview-model.js";
import { PatientScreen } from "./patient-preview.js";

/** Expo's local patient navigation. No app links, sessions or providers are enabled. */
export function PatientApp() {
  const [history,setHistory]=useState(startPatientHistory);
  const canGoBack=history.length>1;
  const back=()=>setHistory(popPatientDestination);
  useEffect(()=>{
    if (Platform.OS!=="android") return;
    const listener=BackHandler.addEventListener("hardwareBackPress",()=>{
      if(!canGoBack)return false;
      back();return true;
    });
    return ()=>listener.remove();
  },[canGoBack]);
  const open=(next:PatientDestination)=>setHistory(previous=>pushPatientDestination(previous,next));
  return <PatientScreen route={patientDestination(history)} canGoBack={canGoBack} onBack={back}
    onOpen={open} onResetNavigation={()=>setHistory(startPatientHistory)} />;
}
