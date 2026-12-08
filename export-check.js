const fs=require('fs');const X=require('../public/export.js');
const rows=[['Site','Bâtiment','n°','Remarque'],['Site A','Bât 1',12,'Éclairage « é » & <test>'],['Site B','Bât 2',7,'']];
fs.writeFileSync(process.argv[2]+'/t.xlsx',X.xlsx([{name:'Historique',rows},{name:'Inventaire',rows}]));
const sec=[{heading:'Interventions en cours',cols:[{h:'Site',w:2},{h:'Nature',w:3}],rows:Array.from({length:120},(_,i)=>['Site é'+i,'Batterie (à changer) \\ ok'])}];
fs.writeFileSync(process.argv[2]+'/t.pdf',X.pdf({title:'Bilan éclairages de sécurité',lines:['Période : tout','Édité le 23/11/2026'],sections:sec}));
