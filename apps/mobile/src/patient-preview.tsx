import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo, Platform, Pressable, SafeAreaView, ScrollView, StatusBar,
  StyleSheet, Text, TextInput, View
} from "react-native";
import {
  accessFor,growthSeries,recoveryCopy,recoveryModes,ctaFor, draftsFor, emptyFor, findScreen, forms, groups, journey, runSecondary, screenRows,
  screens, secondaryActions, submitForm, uiInitial, type UIResult, type Values, type RecoveryMode, type PatientDestination
} from "./patient-preview-model.js";

type ButtonProps={label:string;onPress:()=>void;primary?:boolean;selected?:boolean;radio?:boolean};
function Button({label,onPress,primary,selected,radio}:ButtonProps){
  return <Pressable onPress={onPress} accessibilityRole={radio?"radio":"button"}
    accessibilityState={radio?{checked:selected}:{selected}}
    style={({pressed})=>[styles.button,primary&&styles.primary,selected&&styles.selected,pressed&&styles.pressed]}>
    <Text style={[styles.buttonText,primary&&styles.primaryText]}>{label}</Text>
  </Pressable>;
}
type ScreenProps = {
  route: PatientDestination; canGoBack:boolean; onBack:()=>void;
  onOpen:(destination:PatientDestination)=>void; onResetNavigation:()=>void;
};
export function PatientScreen({route,canGoBack,onBack,onOpen,onResetNavigation}:ScreenProps){
  const lastScreen = useRef("dashboard");
  const expectedNavigation=useRef<string|null>(null);
  const view=route.kind;
  const key=route.kind==="screen"?route.key:lastScreen.current;
  const [state,setState]=useState(uiInitial);
  const [values,setValues]=useState<Values>({});
  const [errors,setErrors]=useState<Record<string,string>>({});
  const [notice,setNotice]=useState("");
  const [scenario,setScenario]=useState<RecoveryMode|null>(null);
  const [showStates,setShowStates]=useState(false);
  const scroll=useRef<ScrollView>(null);
  const screen=findScreen(key)??screens[0]!, form=forms[key]!;
  const rows=screenRows(key,state),empty=emptyFor(key),blocked=accessFor(key,state);
  const conditions=scenario?recoveryCopy(scenario):null;
  const readOnly=conditions?.readonly===true&&key!=="emergency"&&key!=="minor-emergency";
  const action=readOnly?null:ctaFor(key,state);
  const step=journey.findIndex(x=>x===key);
  useEffect(()=>{
    scroll.current?.scrollTo({y:0,animated:false});
    if(view==="screen")AccessibilityInfo.announceForAccessibility(screen.title);
  },[key,view,screen.title]);
  useEffect(()=>{
    if(view!=="screen")return;
    lastScreen.current=key;
    setValues(draftsFor(key,state));setErrors({});setScenario(null);setShowStates(false);
    if (expectedNavigation.current===key) expectedNavigation.current=null;
    else setNotice("");
  },[key,view]); // History changes should show the selected screen's draft, not another screen's inputs.
  function open(next:string,newState=state,message=""){
    if(!findScreen(next))return;
    if(key!==next||view==="directory")expectedNavigation.current=next;
    setValues(draftsFor(next,newState));setErrors({});setNotice(message);setScenario(null);setShowStates(false);
    onOpen({kind:"screen",key:next});
  }
  function edit(name:string,value:string|boolean){
    setValues(previous=>({...previous,[name]:value}));setErrors(previous=>({...previous,[name]:""}));
  }
  function apply(result:UIResult){
    setState(result.state);
    if(result.go)open(result.go,result.state,result.message);
    else{setNotice(result.message);setErrors(result.errors??{});}
    if(Platform.OS==="ios")AccessibilityInfo.announceForAccessibility(result.message);
    if(!result.errors&&!result.go&&form.fields.some(f=>f.kind==="password"))
      setValues(previous=>({...previous,password:"",confirm:""}));
  }
  function reset(){
    setState(uiInitial);setValues({});setErrors({});setScenario(null);setShowStates(false);
    expectedNavigation.current=key!=="dashboard"||view==="directory"?"dashboard":null;
    setNotice("Synthetic workspace reset.");onResetNavigation();
  }
  return <SafeAreaView style={styles.safe}>
    <View style={styles.top}>
      <View style={styles.brandIcon}><Text style={styles.brandSymbol} accessibilityElementsHidden importantForAccessibility="no">✦</Text></View>
      <View style={styles.brandLabels}><Text style={styles.brand}>NelyoHealth</Text><Text style={styles.caption}>Patient workspace</Text></View>
      {canGoBack&&<Button label="Back" onPress={onBack}/>}
      <Button label="Reset demo" onPress={reset}/>
    </View>
    <View style={styles.banner}>
      <Text style={styles.bannerStrong}>Local app workspace · {Platform.OS==="ios"?"iOS":"Android"}</Text>
      <Text style={styles.bannerCopy}>Use invented information only. Nothing connects to a live service.</Text>
      <Button label="Emergency guidance" onPress={()=>open("emergency")}/>
    </View>
    <ScrollView ref={scroll} contentContainerStyle={styles.inner} keyboardShouldPersistTaps="handled">
      {view==="directory"?<>
        <Text style={styles.kicker}>PATIENT WORKSPACE</Text>
        <Text style={styles.directoryTitle} accessibilityRole="header">Screen directory</Text>
        <Text style={styles.body}>{screens.length} screens. Browse freely or follow the first-visit walkthrough.</Text>
        <Button label="Start first-visit walkthrough" onPress={()=>open("create-account")} primary/>
        {groups.map(group=><View style={styles.directoryGroup} key={group}>
          <Text style={styles.sectionTitle} accessibilityRole="header">{group}</Text>
          {screens.filter(item=>item.group===group).map(item=><Button key={item.key}
            label={item.title} onPress={()=>open(item.key)} selected={item.key===key}/>)}
        </View>)}
      </>:<>
        <Text style={styles.kicker}>PATIENT WORKSPACE / {screen.group.toUpperCase()}</Text>
        <View style={styles.hero}>
          <View style={styles.flag}><Text style={styles.flagText}>SYNTHETIC WALKTHROUGH</Text></View>
          <Text style={styles.title} accessibilityRole="header">{screen.title}</Text>
          <Text style={styles.heroCopy}>{screen.intro}</Text>
        </View>
        {step>=0&&<Text style={styles.progress}>Step {step+1} of {journey.length}</Text>}
        <View style={styles.card}>
          <Text style={styles.sectionTitle} accessibilityRole="header">{form.heading}</Text>
          {(form.help||screen.note)&&<Text style={styles.note}>{form.help??screen.note}</Text>}
          {blocked&&<Text style={styles.guard} accessibilityLiveRegion="polite">{blocked}</Text>}
          <Button label={showStates?"Hide test states":"Test a screen state"} onPress={()=>setShowStates(!showStates)}/>
          {showStates&&<View style={styles.actionArea} accessibilityRole="radiogroup" accessibilityLabel="Synthetic screen state">
            {recoveryModes.map(mode=><Button key={mode} label={mode} radio selected={scenario===mode} onPress={()=>setScenario(mode)}/>)}
          </View>}
          {conditions&&<View style={styles.actionArea}>
            <Text accessibilityLiveRegion="polite" style={styles.feedback}>{scenario}: {conditions.body}</Text>
            <Button label={conditions.retry} onPress={()=>setScenario(null)}/>
          </View>}
          {key==="minor-growth"&&!readOnly&&growthSeries(state).length>0&&<View style={styles.actionArea}>
            <Text style={styles.label}>Fictional series (illustrative units)</Text>
            {growthSeries(state).map(x=><View key={x.label} accessible accessibilityLabel={x.label+": "+x.value+" fictional units"}>
              <Text style={styles.body}>{x.label} · {x.value}</Text><View style={styles.meter}><View style={[styles.meterFill,{width:`${x.value}%`}]} /></View>
            </View>)}
          </View>}
          {!readOnly&&rows.map(item=><View style={styles.row} key={item.label}>
            <Text style={styles.label}>{item.label}</Text><Text style={styles.body}>{item.value}</Text>
          </View>)}
          {!rows.length&&empty&&<Text style={styles.empty}>{empty}</Text>}
          {notice?<Text style={styles.feedback} accessibilityLiveRegion="polite">{notice}</Text>:null}
          {action&&<View style={styles.actionArea} key={key}>
            {form.fields.map(f=><View style={styles.field} key={f.name}>
              {f.kind==="check"?<Pressable
                accessibilityRole="checkbox" accessibilityState={{checked:values[f.name]===true}}
                accessibilityLabel={f.label+(f.required?", required":"")}
                onPress={()=>edit(f.name,values[f.name]!==true)} style={styles.check}>
                <Text style={styles.checkMark} accessibilityElementsHidden>{values[f.name]===true?"☑":"☐"}</Text>
                <Text style={[styles.label,styles.checkText]}>{f.label}</Text>
              </Pressable>:<>
                <Text style={styles.label}>{f.label}{f.required?" *":""}</Text>
                {f.kind==="select"?<View accessibilityRole="radiogroup" accessibilityLabel={f.label} style={styles.actionArea}>
                  {f.options?.map(option=><Button key={option} label={option} radio selected={values[f.name]===option}
                    onPress={()=>edit(f.name,option)}/>)}
                </View>:<TextInput
                  value={String(values[f.name]??"")} onChangeText={text=>edit(f.name,text)}
                  style={[styles.input,f.kind==="multiline"&&styles.multiline,errors[f.name]&&styles.invalidInput]}
                  accessibilityLabel={f.label+(f.required?", required":"")}
                  accessibilityHint={errors[f.name]||f.hint}
                  autoCorrect={false} autoComplete="off" autoCapitalize="none"
                  secureTextEntry={f.kind==="password"} multiline={f.kind==="multiline"}
                  keyboardType={f.kind==="email"?"email-address":f.kind==="code"?"number-pad":"default"}
                  maxLength={f.kind==="multiline"?500:f.kind==="code"?6:100}/>}</>}
              {f.hint&&<Text style={styles.note}>{f.hint}</Text>}
              {errors[f.name]?<Text style={styles.error}>{errors[f.name]}</Text>:null}
            </View>)}
            <Button label={action} primary onPress={()=>apply(submitForm(key,values,state))}/>
          </View>}
          <View style={styles.actionArea}>
            {!readOnly&&secondaryActions(key,state).map(x=><Button key={x.id} label={x.label}
              onPress={()=>apply(runSecondary(key,x.id,state))}/>)}
            {form.links?.map(x=><Button key={x.key} label={x.label} onPress={()=>open(x.key)}/>)}
            {key==="booking"&&state.appointment==="booked"&&<Button label="Open waiting room" onPress={()=>open("waiting-room")}/>}
          </View>
        </View>
        <Text style={styles.caption}>Screen {screen.id} · Demo state resets on restart.</Text>
      </>}
    </ScrollView>
    <View style={styles.bar}>
      <View style={styles.barItem}><Button label="Dashboard" onPress={()=>open("dashboard")}/></View>
      <View style={styles.barItem}><Button label="Appointments" onPress={()=>open("availability")}/></View>
      <View style={styles.barItem}><Button label="All screens" primary={view==="directory"} onPress={()=>onOpen({kind:"directory"})}/></View>
    </View>
  </SafeAreaView>;
}

const ink="#152D2A", muted="#48645D", teal="#114A3F", line="#D9E6DF", wash="#EEF7F2";
const styles=StyleSheet.create({
  safe:{flex:1,backgroundColor:"#F6FAF8",paddingTop:Platform.OS==="android"?StatusBar.currentHeight??0:0},
  top:{flexDirection:"row",alignItems:"center",gap:9,paddingHorizontal:14,paddingVertical:10,backgroundColor:"#FFF"},
  brandIcon:{backgroundColor:teal,borderRadius:9,width:35,height:35,justifyContent:"center",alignItems:"center"},
  brandSymbol:{color:"#FFF",fontSize:20,fontWeight:"700"},brandLabels:{flex:1,minWidth:0},
  brand:{fontSize:17,fontWeight:"800",color:ink}, caption:{fontSize:12,color:muted,lineHeight:18},
  banner:{backgroundColor:"#FFF2D9",paddingHorizontal:15,paddingVertical:8},
  bannerStrong:{fontWeight:"800",color:"#63491D",fontSize:13},bannerCopy:{color:"#63491D",lineHeight:19,fontSize:12},
  inner:{padding:16,gap:12,paddingBottom:28,width:"100%",maxWidth:740,alignSelf:"center"},
  kicker:{fontSize:10,color:muted,letterSpacing:1.1,fontWeight:"800"},
  hero:{backgroundColor:"#124738",borderRadius:17,padding:20,gap:8},
  flag:{alignSelf:"flex-start",backgroundColor:"#DFF2E9",paddingHorizontal:9,paddingVertical:4,borderRadius:14},
  flagText:{fontSize:10,color:teal,fontWeight:"800",letterSpacing:.2},
  title:{fontSize:32,color:"#FFF",lineHeight:38,fontWeight:"800"},
  heroCopy:{fontSize:15,color:"#E0F0EA",lineHeight:22},
  directoryTitle:{fontSize:31,lineHeight:37,color:ink,fontWeight:"800"},
  directoryGroup:{gap:6,marginTop:8},card:{backgroundColor:"#FFF",borderColor:line,borderWidth:1,borderRadius:14,padding:15,gap:8},
  cardTop:{flexDirection:"row",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:5},
  sectionTitle:{fontSize:17,fontWeight:"800",color:ink},pill:{backgroundColor:wash,color:teal,fontSize:12,fontWeight:"700",borderRadius:16,paddingHorizontal:8,paddingVertical:4},
  row:{borderBottomColor:line,borderBottomWidth:1,paddingVertical:8,gap:2},
  label:{fontWeight:"700",color:ink,fontSize:14},body:{fontSize:14,lineHeight:20,color:muted},
  note:{fontSize:13,lineHeight:20,color:muted},progress:{color:muted,fontSize:12},
  feedback:{padding:9,backgroundColor:wash,borderLeftWidth:3,borderLeftColor:"#32836D",color:ink,lineHeight:20},
  actionArea:{gap:6,marginTop:6},
  button:{minHeight:46,paddingVertical:8,paddingHorizontal:10,borderWidth:1,borderColor:"#AAC6BA",borderRadius:8,justifyContent:"center",backgroundColor:"#FFF"},
  buttonText:{color:teal,fontSize:13,fontWeight:"700",textAlign:"center"},
  primary:{backgroundColor:teal,borderColor:teal},primaryText:{color:"#FFF"},
  selected:{backgroundColor:wash,borderColor:"#428374"},pressed:{opacity:.72},
  bar:{flexDirection:"row",padding:8,gap:6,backgroundColor:"#FFF",borderTopColor:line,borderTopWidth:1},
  barItem:{flex:1},
  field:{gap:5,marginBottom:7},input:{backgroundColor:"#FBFDFC",color:ink,minHeight:47,
    borderColor:"#A9C2B7",borderWidth:1,borderRadius:8,paddingHorizontal:10,paddingVertical:8,fontSize:16},
  multiline:{minHeight:88,textAlignVertical:"top"},invalidInput:{borderColor:"#982C31"},
  guard:{padding:9,color:"#683B15",backgroundColor:"#FFF2D9",fontWeight:"700"},
  meter:{backgroundColor:wash,height:9,borderRadius:5,overflow:"hidden"},
  meterFill:{backgroundColor:teal,height:9},
  error:{color:"#982C31",fontWeight:"700",fontSize:13,lineHeight:19},
  check:{flexDirection:"row",alignItems:"center",minHeight:45,borderColor:line,borderWidth:1,
    borderRadius:8,padding:9,gap:8},checkMark:{fontSize:23,color:teal},checkText:{flex:1},
  empty:{borderColor:line,borderStyle:"dashed",borderWidth:1,padding:9,color:muted,lineHeight:19}
});
