import { mountHeader } from './ui.js?v=ink261223e';
const path = location.pathname;
const pricing = /\/pricing(?:\.html|\/)?$/.test(path);
mountHeader(pricing ? 'pricing' : 'other', {quiet:true}).catch(e=>console.error('Navigation',e?.name));
