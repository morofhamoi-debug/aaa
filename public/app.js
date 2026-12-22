const menu=document.querySelector('.menu'),nav=document.querySelector('#nav');
function closeMenu(){if(!menu||!nav)return;menu.setAttribute('aria-expanded','false');menu.setAttribute('aria-label','Открыть меню');nav.classList.remove('open')}
menu&&menu.addEventListener('click',()=>{const open=menu.getAttribute('aria-expanded')==='true';menu.setAttribute('aria-expanded',String(!open));menu.setAttribute('aria-label',open?'Открыть меню':'Закрыть меню');nav.classList.toggle('open',!open)});
nav&&nav.querySelectorAll('a').forEach(a=>a.addEventListener('click',closeMenu));
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu()});
const observer='IntersectionObserver'in window?new IntersectionObserver((entries,obs)=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add('visible');obs.unobserve(entry.target)}}),{threshold:.12}):null;
document.querySelectorAll('.reveal').forEach(el=>observer?observer.observe(el):el.classList.add('visible'));
document.querySelector('#year').textContent=String(new Date().getFullYear());
let config={phone:'',email:'',telegram:'',address:'',mapUrl:''};
function esc(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function validUrl(v){try{const u=new URL(v);return ['https:','http:'].includes(u.protocol)?u.href:''}catch{return ''}}
async function loadConfig(){try{const r=await fetch('/api/site-config');if(!r.ok)return;config={...config,...await r.json()};const links=[];
if(config.phone){const p=String(config.phone).replace(/[^+\d]/g,'');if(p)links.push('<a href="tel:'+esc(p)+'">'+esc(config.phone)+'</a>')}
if(config.email&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.email))links.push('<a href="mailto:'+encodeURIComponent(config.email)+'">'+esc(config.email)+'</a>');
const tg=validUrl(config.telegram);if(tg)links.push('<a target="_blank" rel="noopener noreferrer" href="'+esc(tg)+'">Telegram ↗</a>');
const map=validUrl(config.mapUrl);if(map)links.push('<a target="_blank" rel="noopener noreferrer" href="'+esc(map)+'">Как добраться ↗</a>');
if(config.address)links.push('<small>'+esc(config.address)+'</small>');
if(links.length)document.querySelector('#contact-details').innerHTML='<span>КОНТАКТЫ АКАДЕМИИ</span><div class="contact-links">'+links.join('')+'</div>';
}catch{}}
loadConfig();
document.querySelector('#lead-form').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;if(!form.reportValidity())return;const d=new FormData(form),name=String(d.get('name')||'').trim().slice(0,60),age=String(d.get('age')||''),phone=String(d.get('phone')||'').trim().slice(0,24),status=document.querySelector('#form-status');
if(!name||!/^[0-9]{1,2}$/.test(age)||!phone){status.textContent='Проверьте заполнение полей.';return}
const message='Здравствуйте! Хочу узнать о занятиях в Academy of Champions.\nИмя: '+name+'\nВозраст: '+age+'\nТелефон: '+phone;
const wa=String(config.phone||'').replace(/\D/g,'');
if(wa.length>=8){window.open('https://wa.me/'+wa+'?text='+encodeURIComponent(message),'_blank','noopener,noreferrer');status.textContent='Открылся WhatsApp с подготовленной заявкой. Проверьте сообщение и отправьте его.';return}
if(config.email&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.email)){window.location.href='mailto:'+encodeURIComponent(config.email)+'?subject='+encodeURIComponent('Заявка — Academy of Champions')+'&body='+encodeURIComponent(message);status.textContent='Открылось почтовое приложение с подготовленной заявкой. Отправьте письмо.';return}
try{await navigator.clipboard.writeText(message);status.textContent='Заявка скопирована. Контакты для прямой отправки пока не настроены.'}catch{status.textContent='Контакты академии пока не настроены. Свяжитесь с представителем академии напрямую.'}
});
