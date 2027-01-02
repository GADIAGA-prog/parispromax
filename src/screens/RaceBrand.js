import React from 'react';
import { Image, Text, View, Pressable, StyleSheet, Platform, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export const navy = '#07152c';
export const lime = '#c4fa47';
export const canvas = '#eef3fb';
export const relief = {
  backgroundColor:'#fff', borderRadius:18, borderWidth:1, borderColor:'#d7e1ef',
  borderBottomWidth:3, borderBottomColor:'#ccd9eb', elevation:3,
  shadowColor:'#0d234d', shadowOpacity:0.12, shadowRadius:8, shadowOffset:{width:0,height:4},
};
const display = {fontFamily:Platform.OS==='android'?'sans-serif-condensed':undefined,
  fontWeight:'900',fontStyle:'italic',textTransform:'uppercase',letterSpacing:-0.6};

export function Masthead({action,onPress}) {
  const {width}=useWindowDimensions();
  return <View style={s.bar}>
    <View style={s.identity} accessible accessibilityLabel="ParisPromax">
      <Image style={s.logo} source={require('../../assets/logo-emblem-app.png')} resizeMode="contain"/>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[s.brand,{fontSize:width<370?17:21}]}>PARISPRO<Text style={{color:lime}}>MAX</Text></Text>
    </View>
    {action ? <Pressable accessibilityRole="button" onPress={onPress} style={({pressed})=>[s.action,s.short,pressed&&s.down]}>
      <Text style={s.actionLabel}>{action}</Text><Ionicons name="arrow-forward" size={15} color={navy}/>
    </Pressable> : <View style={s.stripes}>{[0,1,2].map(i=><View key={i} style={[s.stripe,{opacity:1-i*0.3}]}/>)}</View>}
  </View>;
}

export function RaceHero({eyebrow,title,subtitle,source,action,onPress,children,compact=false}) {
  return <View style={[s.outer,compact&&{marginBottom:12}]}>
    <View style={[s.hero,compact&&s.compact]}>
      <Image accessible={false} source={source||require('../../assets/race-finish.jpg')} resizeMode="cover" style={s.photo}/>
      <View pointerEvents="none" style={s.tint}/>
      <View style={s.line}><View style={s.dash}/><Text style={s.eyebrow}>{eyebrow}</Text></View>
      <Text accessibilityRole="header" style={[s.head,compact&&{fontSize:25,lineHeight:29}]}>{title}</Text>
      {!!subtitle && <Text style={s.subtitle}>{subtitle}</Text>}
      {children}
      {!!action && <Pressable accessibilityRole="button" onPress={onPress} style={({pressed})=>[s.action,{marginTop:16},pressed&&s.down]}>
        <Text style={s.actionLabel}>{action}</Text><Ionicons name="arrow-forward" size={17} color={navy}/>
      </Pressable>}
    </View>
  </View>;
}

export function RaceTabs({items,value,onChange}) {
  return <View style={s.tabs}>{items.map(([key,label])=>
    <Pressable key={key} accessibilityRole="tab" accessibilityState={{selected:value===key}}
      onPress={()=>onChange(key)} style={[s.tab,value===key&&s.active]}>
      <Text style={[s.tabLabel,value===key&&{color:lime}]}>{label}</Text>
    </Pressable>)}</View>;
}
const s=StyleSheet.create({
  bar:{backgroundColor:navy,minHeight:64,paddingVertical:10,paddingHorizontal:15,flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10},
  identity:{flexDirection:'row',alignItems:'center',gap:8,flexShrink:1},
  brand:{...display,color:'#fff',flexShrink:1},
  logo:{width:37,height:37,borderRadius:19},
  stripes:{flexDirection:'row',gap:4,paddingRight:5},
  stripe:{width:5,height:19,backgroundColor:lime,transform:[{skewX:'-20deg'}]},
  outer:{...relief,backgroundColor:navy,borderColor:'#23395d',borderBottomColor:'#183455',borderRadius:22,marginBottom:18},
  hero:{minHeight:223,padding:20,justifyContent:'center',borderRadius:20,overflow:'hidden'},
  compact:{minHeight:122,padding:17},
  photo:{position:'absolute',width:'100%',height:'100%',top:0,left:0},
  tint:{position:"absolute",top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(4,18,43,0.68)'},
  line:{flexDirection:'row',alignItems:'center',gap:8},
  dash:{width:22,height:3,borderRadius:2,backgroundColor:lime},
  eyebrow:{color:lime,fontWeight:'900',fontSize:11,letterSpacing:1.1,textTransform:'uppercase',flexShrink:1},
  head:{...display,color:'#fff',marginTop:10,fontSize:31,lineHeight:35,textShadowColor:'#07152c',textShadowRadius:4,textShadowOffset:{width:0,height:2}},
  subtitle:{color:'#edf4ff',fontWeight:'600',fontSize:13,lineHeight:19,marginTop:7},
  action:{backgroundColor:lime,borderBottomColor:'#82b623',borderBottomWidth:3,borderRadius:12,paddingVertical:12,paddingHorizontal:15,alignSelf:'flex-start',flexDirection:'row',alignItems:'center',gap:9},
  short:{alignSelf:'center',paddingVertical:10,paddingHorizontal:12,gap:6},
  down:{opacity:0.87,transform:[{translateY:2}]},
  actionLabel:{color:navy,fontSize:13,fontWeight:'900',flexShrink:1},
  tabs:{padding:4,flexDirection:'row',borderRadius:16,backgroundColor:'#dce6f4',marginVertical:12},
  tab:{flex:1,alignItems:'center',justifyContent:'center',minHeight:42,paddingHorizontal:4,borderRadius:12},
  active:{backgroundColor:navy,elevation:2},
  tabLabel:{fontSize:13,fontWeight:'800',color:'#314766',textAlign:'center'},
});
