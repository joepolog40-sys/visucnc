/* Exemples fictifs, un par connecteur, pour la prise en main et les tests. */
CNC.samples = {
  woodwop: {
    name: 'exemple-cote-armoire.mpr',
    tools: { 101: 16, 102: 8, 130: 6 },
    text: String.raw`[H
VERSION="4.0"
WW="6.0"
INCH="0"
MAT="WEEKE"
_BSX=720.000000
_BSY=420.000000
_BSZ=19.000000

[001
l="720"
KM="Longueur"
b="420"
KM="Largeur"
d="19"
KM="Epaisseur"
recul="37"
KM="Recul systeme 32"
r="60"
KM="Rayon d'angle"

]1
$E0
KP
X=l/2
Y=0
Z=0
KO=00

$E1
KL
X=l
Y=0

$E2
KL
X=l
Y=b-r

$E3
KA
X=l-r
Y=b
R=r
DS=1

$E4
KL
X=0
Y=b

$E5
KL
X=0
Y=0

$E6
KL
X=l/2
Y=0

]2
$E0
KP
X=430
Y=250
Z=0
KO=00

$E1
KL
X=560
Y=250

$E2
KA
X=560
Y=310
I=560
J=280
DS=1

$E3
KL
X=430
Y=310

$E4
KA
X=430
Y=250
I=430
J=280
DS=1

<100 \WerkStck\
LA="l"
BR="b"
DI="d"
FNX="5"
FNY="5"
RL="l+10"
RB="b+10"

<101 \Kommentar\
KM="Cote d'armoire, piece de demonstration"

<105 \Konturfraesen\
EA="1:0"
MDA="TAN"
RK="WRKR"
EE="1:6"
MDE="TAN_AB"
EM="0"
RI="1"
TNO="101"
S_="STANDARD"
F_="STANDARD"
ZA="-1"

<105 \Konturfraesen\
EA="2:0"
MDA="SEN"
RK="WRKL"
EE="2:4"
MDE="SEN_AB"
TNO="102"
ZA="-0.5"

<102 \BohrVert\
XA="64"
YA="recul"
BM="LS"
TI="13"
DU="5"
AN="10"
AB="32"
XR="1"
YR="0"

<102 \BohrVert\
XA="64"
YA="b-recul"
BM="LS"
TI="13"
DU="5"
AN="10"
AB="32"
XR="1"
YR="0"

<102 \BohrVert\
XA="l-110"
YA="22.5"
BM="LS"
TI="13"
DU="35"

<102 \BohrVert\
XA="110"
YA="b/2"
BM="LSL"
TI="d"
DU="60"
??="l>600"

<109 \Nuten\
XA="0"
YA="b-14"
XE="l-r-20"
YE="b-14"
NB="4"
RK="NOWRK"
EM="MOD0"
TI="9"
T_="140"

<112 \Tasche\
XA="300"
YA="140"
LA="150"
BR="70"
RD="8"
WI="0"
TI="8"
ZT="0"
XY="80"
T_="102"

<103 \BohrHoriz\
XA="0"
YA="60"
ZA="d/2"
BM="XP"
TI="34"
DU="8"
AN="3"
AB="128"

<103 \BohrHoriz\
XA="l"
YA="60"
ZA="d/2"
BM="XM"
TI="34"
DU="8"
AN="2"
AB="128"
!
`
  },
  biesse: {
    name: 'exemple-biesse.cix',
    tools: { E1: 12, LAMA: 4 },
    text: `BEGIN ID CID3
	REL= 5.0
END ID

BEGIN MAINDATA
	LPX=600
	LPY=400
	LPZ=18
	ORLST="5"
END MAINDATA

BEGIN MACRO
	NAME=BV
	PARAM,NAME=ID,VALUE="P1001"
	PARAM,NAME=SIDE,VALUE=0
	PARAM,NAME=CRN,VALUE="1"
	PARAM,NAME=X,VALUE=64
	PARAM,NAME=Y,VALUE=37
	PARAM,NAME=Z,VALUE=0
	PARAM,NAME=DP,VALUE=12
	PARAM,NAME=DIA,VALUE=5
	PARAM,NAME=THR,VALUE=NO
	PARAM,NAME=RTY,VALUE=rpX
	PARAM,NAME=DX,VALUE=32
	PARAM,NAME=DY,VALUE=0
	PARAM,NAME=NRP,VALUE=8
END MACRO

BEGIN MACRO
	NAME=BG
	PARAM,NAME=ID,VALUE="P1002"
	PARAM,NAME=SIDE,VALUE=1
	PARAM,NAME=CRN,VALUE="1"
	PARAM,NAME=X,VALUE=80
	PARAM,NAME=Y,VALUE=LPZ/2
	PARAM,NAME=Z,VALUE=0
	PARAM,NAME=DP,VALUE=30
	PARAM,NAME=DIA,VALUE=8
	PARAM,NAME=RTY,VALUE=rpX
	PARAM,NAME=DX,VALUE=120
	PARAM,NAME=NRP,VALUE=3
END MACRO

BEGIN MACRO
	NAME=GEO
	PARAM,NAME=ID,VALUE="G1"
	PARAM,NAME=SIDE,VALUE=0
	PARAM,NAME=CRN,VALUE="2"
	PARAM,NAME=DP,VALUE=0
END MACRO
BEGIN MACRO
	NAME=START_POINT
	PARAM,NAME=X,VALUE=350
	PARAM,NAME=Y,VALUE=100
END MACRO
BEGIN MACRO
	NAME=LINE_EP
	PARAM,NAME=XE,VALUE=480
	PARAM,NAME=YE,VALUE=100
END MACRO
BEGIN MACRO
	NAME=ARC_EPCE
	PARAM,NAME=XE,VALUE=480
	PARAM,NAME=YE,VALUE=220
	PARAM,NAME=XC,VALUE=480
	PARAM,NAME=YC,VALUE=160
	PARAM,NAME=DIR,VALUE=dirCCW
END MACRO
BEGIN MACRO
	NAME=LINE_EP
	PARAM,NAME=XE,VALUE=350
	PARAM,NAME=YE,VALUE=220
END MACRO
BEGIN MACRO
	NAME=LINE_EP
	PARAM,NAME=XE,VALUE=350
	PARAM,NAME=YE,VALUE=100
END MACRO
BEGIN MACRO
	NAME=ENDPATH
END MACRO
BEGIN MACRO
	NAME=ROUTG
	PARAM,NAME=ID,VALUE="P1003"
	PARAM,NAME=GID,VALUE="G1"
	PARAM,NAME=Z,VALUE=0
	PARAM,NAME=DP,VALUE=8
	PARAM,NAME=DIA,VALUE=12
	PARAM,NAME=CRC,VALUE=2
	PARAM,NAME=TNM,VALUE="E1"
END MACRO

BEGIN MACRO
	NAME=CUT_X
	PARAM,NAME=SIDE,VALUE=0
	PARAM,NAME=CRN,VALUE="1"
	PARAM,NAME=X,VALUE=0
	PARAM,NAME=Y,VALUE=LPY-20
	PARAM,NAME=DP,VALUE=8
	PARAM,NAME=L,VALUE=LPX
	PARAM,NAME=TH,VALUE=4
	PARAM,NAME=CRC,VALUE=0
END MACRO
`
  },
  scm: {
    name: 'exemple-scm.xcs',
    tools: { E03: 10 },
    text: `// Exemple fictif Maestro
CreateFinishedWorkpieceBox("Tablette", 800, 350, 18);
SelectWorkplane("Top");
CreateDrill("Trou 1", 50, 60, 12, 8, "", TypeOfProcess.Drilling, "", "-1", 1, -1, -1, "P");
CreateDrill("Trou 2", 50, 290, 12, 8, "", TypeOfProcess.Drilling, "", "-1", 1, -1, -1, "P");
CreatePolyline("Decoupe", 250, 100);
AddSegmentToPolyline(550, 100);
AddSegmentToPolyline(550, 250);
AddSegmentToPolyline(250, 250);
AddSegmentToPolyline(250, 100);
CreateRoughFinish("Rainure cadre", 6, "", TypeOfProcess.GeneralRouting, "E03", "-1", 1);
SelectWorkplane("Left");
CreateDrill("Tourillon 1", 80, 9, 25, 8, "", TypeOfProcess.Drilling, "", "-1", 1, -1, -1, "P");
CreateDrill("Tourillon 2", 270, 9, 25, 8, "", TypeOfProcess.Drilling, "", "-1", 1, -1, -1, "P");
`
  },
  gcode: {
    name: 'exemple-gcode.nc',
    tools: { 1: 12, 2: 6 },
    stock: { l: 400, b: 250, t: 18 },
    zero: 'dessus',
    text: `%
(Exemple fictif)
G21 G90 G17
T1 M6 (Fraise D=12)
S18000 M3
G0 X60 Y60 Z20
G1 Z-6 F1500
G1 X340 F5000
G3 X340 Y190 I0 J65
G1 X60
G3 X60 Y60 I0 J-65
G0 Z20
G0 X200 Y125
G1 Z0 F1000
G2 X200 Y125 I-30 J0 Z-3
G2 X200 Y125 I-30 J0 Z-6
G2 X200 Y125 I-30 J0
G0 Z20
T2 M6 (Meche D=6)
G81 X20 Y20 Z-19 R3 F2000
X380
Y230
X20
G80
G0 Z50
M30
%
`
  }
};
