// Author-only service reminders. No titles, filenames, invitation links or
// profile strings in mail. A forwarded URL is not an access grant.
import type { Doc, Locale } from './email.ts';

type Section = [subject: string, description: string, action: string];
type Copy = {
  draft: Section;
  closed: Section;
  public: Section;
  multiple: { draftTitle: string; draft: string; closed: string; public: string };
  combined: string;
  unsubscribe: string;
};

export const REMINDERS: Record<Locale, Copy> = {
  en: {
    draft: ['Ready to finish your album?', 'You have an unpublished draft. Pick up where you left off, check who can see it and publish when you’re ready.', 'Continue editing'],
    closed: ['Want to share your story with everyone?', 'Your album has a limited audience. To let anyone see it, choose “Public” and confirm. You can also leave the current settings as they are.', 'Review who can see it'],
    public: ['Share your album on social media', 'Your album is public. Open it, check how it looks and use the share icon to post the link on social media or send it to friends.', 'Open album'],
    multiple: {
      draftTitle: "Finish your albums",
      draft: "Your drafts are saved. Choose who can see each album and publish it when you’re ready.",
      closed: "These albums have a limited audience. You can keep them that way or choose “Public” and confirm for each one you’d like to share more widely.",
      public: "Your albums are public. Open each one and use the share icon to post the link on social media or send it to friends.",
    },
    combined: 'Your albums on Albums.ink',
    unsubscribe: 'Turn off album reminders',
  },
  ru: {
    draft: ['Закончите свой альбом', 'У вас остался неопубликованный черновик. Продолжите с того места, где остановились, выберите, кто увидит альбом, и опубликуйте его, когда будете готовы.', 'Продолжить работу'],
    closed: ['Хотите рассказать свою историю всему миру?', 'Сейчас доступ к альбому ограничен. Если хотите открыть его для всех, выберите «Всем» и подтвердите публикацию. Можно оставить всё как есть.', 'Проверить доступ'],
    public: ['Поделитесь альбомом в соцсетях', 'Ваш альбом уже открыт для всех. Посмотрите, как он выглядит, и нажмите на значок «Поделиться», чтобы отправить ссылку друзьям или разместить её в соцсетях.', 'Открыть альбом'],
    multiple: {
      draftTitle: "Закончите свои альбомы",
      draft: "У вас есть неопубликованные альбомы. Откройте черновик, проверьте, кто увидит альбом, и опубликуйте его, когда будете готовы.",
      closed: "Доступ к этим альбомам ограничен. Если хотите открыть один из них для всех, выберите «Всем» и подтвердите публикацию. Можно оставить всё как есть.",
      public: "Эти альбомы открыты для всех. Откройте любой из них и нажмите на значок «Поделиться», чтобы отправить ссылку друзьям или разместить её в соцсетях.",
    },
    combined: 'Ваши альбомы на Albums.ink',
    unsubscribe: 'Отключить напоминания об альбомах',
  },
  vi: {
    draft: ['Bạn muốn hoàn tất album chứ?', 'Bạn có bản nháp chưa đăng. Hãy tiếp tục từ chỗ đang làm, chọn người được xem và đăng khi bạn sẵn sàng.', 'Tiếp tục chỉnh sửa'],
    closed: ['Bạn muốn chia sẻ câu chuyện với mọi người?', 'Hiện chỉ một số người có thể xem album. Để ai cũng xem được, hãy chọn “Công khai” rồi xác nhận. Bạn cũng có thể giữ nguyên cài đặt.', 'Xem lại quyền truy cập'],
    public: ['Chia sẻ album lên mạng xã hội', 'Album của bạn đã được công khai. Mở album để xem lại, rồi nhấn biểu tượng chia sẻ để đăng đường dẫn lên mạng xã hội hoặc gửi cho bạn bè.', 'Mở album'],
    multiple: {
      draftTitle: "Hoàn tất các album của bạn",
      draft: "Bạn có các bản nháp chưa đăng. Hãy chọn người có thể xem từng album và đăng khi bạn sẵn sàng.",
      closed: "Các album này có giới hạn người xem. Bạn có thể giữ nguyên hoặc chọn “Công khai” rồi xác nhận cho từng album muốn chia sẻ rộng rãi.",
      public: "Các album này đã được công khai. Hãy mở từng album và nhấn biểu tượng chia sẻ để đăng liên kết lên mạng xã hội hoặc gửi cho bạn bè.",
    },
    combined: 'Album của bạn trên Albums.ink',
    unsubscribe: 'Tắt lời nhắc về album',
  },
  fr: {
    draft: ['Envie de terminer votre album ?', 'Vous avez un brouillon en attente. Reprenez là où vous en étiez, choisissez qui pourra voir votre album et publiez-le quand vous le souhaitez.', 'Reprendre le brouillon'],
    closed: ['Et si vous racontiez votre histoire à tout le monde ?', 'L’accès à votre album est limité. Pour le rendre visible à tous, choisissez « Public » et confirmez. Vous pouvez aussi conserver vos réglages.', 'Vérifier les accès'],
    public: ['Partagez votre album sur les réseaux sociaux', 'Votre album est public. Ouvrez-le pour le relire, puis utilisez l’icône de partage pour publier le lien sur les réseaux sociaux ou l’envoyer à vos proches.', 'Ouvrir l’album'],
    multiple: {
      draftTitle: "Terminez vos albums",
      draft: "Vos brouillons sont enregistrés. Choisissez qui pourra voir chaque album et publiez-le quand vous le souhaitez.",
      closed: "L’accès à ces albums est limité. Vous pouvez le conserver ou choisir « Public » et confirmer pour chaque album que vous souhaitez montrer à tout le monde.",
      public: "Ces albums sont publics. Ouvrez celui de votre choix et utilisez l’icône de partage pour publier le lien sur les réseaux sociaux ou l’envoyer à vos proches.",
    },
    combined: 'Vos albums sur Albums.ink',
    unsubscribe: 'Désactiver les rappels concernant les albums',
  },
  es: {
    draft: ['¿Quieres terminar tu álbum?', 'Tienes un borrador sin publicar. Retómalo donde lo dejaste, elige quién podrá verlo y publícalo cuando quieras.', 'Continuar editando'],
    closed: ['¿Quieres contarle tu historia al mundo?', 'El acceso a tu álbum está limitado. Si quieres que cualquiera pueda verlo, elige «Público» y confirma. También puedes dejarlo como está.', 'Revisar el acceso'],
    public: ['Comparte tu álbum en redes sociales', 'Tu álbum ya es público. Ábrelo, revisa cómo quedó y toca el icono de compartir para publicar el enlace en redes sociales o enviarlo a tus amigos.', 'Abrir álbum'],
    multiple: {
      draftTitle: "Termina tus álbumes",
      draft: "Tienes borradores guardados. Elige quién podrá ver cada álbum y publícalo cuando quieras.",
      closed: "Estos álbumes tienen acceso limitado. Puedes dejarlos así o elegir «Público» y confirmar en los que quieras mostrar a todo el mundo.",
      public: "Estos álbumes ya son públicos. Abre el que quieras y toca el icono de compartir para publicar el enlace en redes sociales o enviarlo a tus amigos.",
    },
    combined: 'Tus álbumes en Albums.ink',
    unsubscribe: 'Desactivar los recordatorios de álbumes',
  },
  de: {
    draft: ['Möchtest du dein Album fertigstellen?', 'Du hast noch einen unveröffentlichten Entwurf. Mach dort weiter, wo du aufgehört hast. Wähle, wer dein Album sehen darf, und veröffentliche es, wenn du bereit bist.', 'Entwurf bearbeiten'],
    closed: ['Möchtest du deine Geschichte mit allen teilen?', 'Dein Album ist nur für einen eingeschränkten Kreis sichtbar. Wähle „Öffentlich“ und bestätige die Änderung, damit alle es sehen können. Du kannst die Einstellung auch so lassen.', 'Sichtbarkeit prüfen'],
    public: ['Teile dein Album in sozialen Netzwerken', 'Dein Album ist öffentlich. Schau es dir noch einmal an und tippe auf das Teilen-Symbol, um den Link zu posten oder an Freunde zu schicken.', 'Album öffnen'],
    multiple: {
      draftTitle: "Stell deine Alben fertig",
      draft: "Deine Entwürfe sind gespeichert. Wähle für jedes Album, wer es sehen darf, und veröffentliche es, wenn du bereit bist.",
      closed: "Diese Alben sind nur für einen eingeschränkten Kreis sichtbar. Du kannst es dabei belassen oder für einzelne Alben „Öffentlich“ wählen und die Änderung bestätigen.",
      public: "Diese Alben sind öffentlich. Öffne ein Album und tippe auf das Teilen-Symbol, um den Link zu posten oder an Freunde zu schicken.",
    },
    combined: 'Deine Alben auf Albums.ink',
    unsubscribe: 'Erinnerungen an Alben ausschalten',
  },
  'zh-CN': {
    draft: ['继续完成你的相册吧', '你有一份尚未发布的草稿。可以从上次停下的地方继续编辑，选好谁能查看，准备好后再发布。', '继续编辑'],
    closed: ['想让更多人看到你的故事吗？', '你的相册目前仅限特定用户查看。选择“公开”并确认后，所有人都能看到。你也可以保留当前设置。', '查看访问设置'],
    public: ['把相册分享到社交平台', '你的相册已公开。打开看看效果，然后点分享图标，把链接发到社交平台或分享给朋友。', '打开相册'],
    multiple: {
      draftTitle: "继续完成你的相册吧",
      draft: "你有几份草稿尚未发布。可以分别设置每本相册的可见范围，准备好后再发布。",
      closed: "这些相册目前仅限特定用户查看。你可以保留当前设置，也可以为想分享的相册选择“公开”并确认。",
      public: "这些相册已公开。打开想分享的相册，点分享图标，就能把链接发到社交平台或分享给朋友。",
    },
    combined: '你在 Albums.ink 的相册',
    unsubscribe: '关闭相册提醒',
  },
  ko: {
    draft: ['앨범을 마저 완성해 볼까요?', '아직 게시하지 않은 초안이 있어요. 지난번에 멈춘 곳부터 이어서 편집하고, 공개 범위를 확인한 뒤 준비되면 게시하세요.', '이어서 편집하기'],
    closed: ['모두에게 내 이야기를 들려주고 싶으세요?', '지금은 앨범을 볼 수 있는 사람이 제한되어 있어요. 누구나 볼 수 있게 하려면 ‘전체 공개’를 선택하고 확인하세요. 현재 설정을 유지해도 돼요.', '공개 범위 확인하기'],
    public: ['앨범을 SNS에 공유해 보세요', '앨범이 전체 공개되었어요. 열어서 확인한 다음 공유 아이콘을 눌러 링크를 SNS에 올리거나 친구에게 보내 보세요.', '앨범 열기'],
    multiple: {
      draftTitle: "앨범을 마저 완성해 볼까요?",
      draft: "저장된 초안이 여러 개 있어요. 앨범마다 공개 범위를 선택하고 준비되면 게시하세요.",
      closed: "이 앨범들은 공개 범위가 제한되어 있어요. 그대로 두거나 모두에게 보여 주고 싶은 앨범에서 ‘전체 공개’를 선택하고 확인하세요.",
      public: "이 앨범들은 전체 공개 상태예요. 원하는 앨범을 열고 공유 아이콘을 눌러 링크를 SNS에 올리거나 친구에게 보내 보세요.",
    },
    combined: 'Albums.ink의 내 앨범',
    unsubscribe: '앨범 알림 끄기',
  },
  ja: {
    draft: ['アルバムの続きを編集しませんか？', 'まだ投稿していない下書きがあります。前回の続きから編集し、公開範囲を確認して、準備ができたら投稿しましょう。', '下書きを編集する'],
    closed: ['あなたの物語をみんなに届けませんか？', '今はアルバムを見られる人が限られています。「公開」を選んで確定すると、誰でも見られるようになります。今の設定のままでもかまいません。', '公開範囲を確認する'],
    public: ['アルバムをSNSでシェアしましょう', 'アルバムが公開されました。仕上がりを確認し、共有アイコンからリンクをSNSに投稿したり、友だちに送ったりできます。', 'アルバムを開く'],
    multiple: {
      draftTitle: "アルバムの続きを編集しませんか？",
      draft: "未投稿の下書きがいくつかあります。アルバムごとに公開範囲を確認して、準備ができたら投稿しましょう。",
      closed: "これらのアルバムは公開範囲が限られています。今の設定のままでも、みんなに見せたいアルバムだけ「公開」を選んで確定してもかまいません。",
      public: "これらのアルバムは公開されています。好きなアルバムを開き、共有アイコンからリンクをSNSに投稿したり、友だちに送ったりできます。",
    },
    combined: 'Albums.inkのあなたのアルバム',
    unsubscribe: 'アルバムのリマインダーを停止する',
  },
  'pt-BR': {
    draft: ['Que tal terminar seu álbum?', 'Você tem um rascunho que ainda não publicou. Continue de onde parou, escolha quem pode ver o álbum e publique quando quiser.', 'Continuar editando'],
    closed: ['Quer contar sua história para todo mundo?', 'Seu álbum tem acesso restrito. Para que qualquer pessoa possa vê-lo, escolha “Público” e confirme. Se preferir, deixe como está.', 'Conferir quem pode ver'],
    public: ['Compartilhe seu álbum nas redes sociais', 'Seu álbum já é público. Abra para ver como ficou e toque no ícone de compartilhar para postar o link nas redes sociais ou enviar aos amigos.', 'Abrir álbum'],
    multiple: {
      draftTitle: "Que tal terminar seus álbuns?",
      draft: "Seus rascunhos estão salvos. Escolha quem pode ver cada álbum e publique quando quiser.",
      closed: "Estes álbuns têm acesso restrito. Você pode deixar como está ou selecionar “Público” e confirmar em cada álbum que quiser mostrar a todos.",
      public: "Estes álbuns já são públicos. Abra o que quiser e toque no ícone de compartilhar para postar o link nas redes sociais ou enviar aos amigos.",
    },
    combined: 'Seus álbuns no Albums.ink',
    unsubscribe: 'Desativar lembretes de álbuns',
  },
  it: {
    draft: ['Vuoi finire il tuo album?', 'Hai una bozza che non hai ancora pubblicato. Riprendi da dove avevi lasciato, scegli chi può vedere l’album e pubblicalo quando vuoi.', 'Riprendi la bozza'],
    closed: ['Vuoi raccontare la tua storia a tutti?', 'L’accesso al tuo album è limitato. Per mostrarlo a tutti, scegli “Pubblico” e conferma. Puoi anche lasciare le impostazioni così come sono.', 'Controlla chi può vederlo'],
    public: ['Condividi il tuo album sui social', 'Il tuo album è pubblico. Aprilo per vedere il risultato, poi usa l’icona di condivisione per pubblicare il link sui social o inviarlo agli amici.', 'Apri l’album'],
    multiple: {
      draftTitle: "Completa i tuoi album",
      draft: "Le tue bozze sono salvate. Scegli chi potrà vedere ogni album e pubblicalo quando vuoi.",
      closed: "L’accesso a questi album è limitato. Puoi lasciarli così oppure scegliere “Pubblico” e confermare per ogni album che vuoi mostrare a tutti.",
      public: "Questi album sono pubblici. Apri quello che preferisci e usa l’icona di condivisione per pubblicare il link sui social o inviarlo agli amici.",
    },
    combined: 'I tuoi album su Albums.ink',
    unsubscribe: 'Disattiva i promemoria sugli album',
  },
  id: {
    draft: ['Mau menyelesaikan albummu?', 'Ada draf yang belum kamu terbitkan. Lanjutkan dari bagian terakhir, pilih siapa yang bisa melihatnya, lalu terbitkan saat kamu siap.', 'Lanjutkan mengedit'],
    closed: ['Ingin berbagi cerita dengan semua orang?', 'Akses ke albummu masih terbatas. Agar semua orang bisa melihatnya, pilih “Publik” lalu konfirmasi. Kamu juga bisa membiarkan pengaturannya seperti sekarang.', 'Periksa akses album'],
    public: ['Bagikan albummu di media sosial', 'Albummu sudah bisa dilihat semua orang. Buka dan periksa hasilnya, lalu ketuk ikon bagikan untuk mengunggah tautan ke media sosial atau mengirimkannya ke teman.', 'Buka album'],
    multiple: {
      draftTitle: "Selesaikan album-albummu",
      draft: "Ada beberapa draf yang belum diterbitkan. Pilih siapa yang boleh melihat setiap album dan terbitkan saat kamu siap.",
      closed: "Akses ke album-album ini terbatas. Kamu bisa membiarkannya atau memilih “Publik” lalu mengonfirmasi untuk setiap album yang ingin kamu tunjukkan kepada semua orang.",
      public: "Semua album ini sudah bisa dilihat siapa saja. Buka album pilihanmu lalu ketuk ikon bagikan untuk memposting tautan di media sosial atau mengirimkannya ke teman.",
    },
    combined: 'Albummu di Albums.ink',
    unsubscribe: 'Matikan pengingat album',
  },
};

const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);

export function reminderDoc(locale: Locale, greeting: string, payload: Record<string, unknown> | undefined, site: string): Doc | null {
  if (!payload || !uuid(payload.token)) return null;
  const copy = REMINDERS[locale];
  const sections: { message: Section; actions: Doc['cta'][] }[] = [];
  const seen = new Set<string>();
  for (const phase of ['draft', 'closed', 'public'] as const) {
    const ids = payload[phase];
    if (!Array.isArray(ids) || !ids.every(uuid)) return null;
    if (!ids.length) continue;
    const [title, description, button] = copy[phase];
    const message: Section = [
      phase === 'draft' && ids.length > 1 ? copy.multiple.draftTitle : title,
      ids.length > 1 ? copy.multiple[phase] : description,
      button,
    ];
    const actions: Doc['cta'][] = [];
    const dates = payload.dates as Record<string, unknown> | undefined;
    const labels = ids.map(id => {
      const date = dates?.[id];
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
      const parsed = new Date(date);
      return Number.isFinite(parsed.getTime()) ? parsed.toLocaleDateString(locale,
        { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
    });
    for (const id of ids) {
      if (seen.has(id)) return null;
      seen.add(id);
      const path = phase === 'public' ? '/album.html?id=' : '/editor.html?id=';
      const date = labels[actions.length];
      const suffix = date && labels.indexOf(date) === labels.lastIndexOf(date) ? date : (date ? date + ' · ' : '') + (actions.length + 1);
      const label = ids.length === 1 ? message[2] : message[2] + ' · ' + suffix;
      actions.push({ label, url: site + path + id + (phase === 'closed' ? '&audience=1' : '') });
    }
    sections.push({ message, actions });
  }
  if (!sections.length) return null;
  const combined = sections.length > 1;
  const subject = combined ? copy.combined : sections[0].message[0];
  const blocks: Doc['blocks'] = [];
  const cta = sections[sections.length - 1].actions.at(-1)!;
  for (const { message, actions } of sections) {
    if (combined) blocks.push({ heading: message[0] });
    blocks.push({ p: message[1] });
    for (const action of actions) if (action !== cta) blocks.push({ action });
  }
  return {
    locale, subject, title: subject, greeting, blocks, cta,
    preheader: sections[0].message[1],
    unsubscribe: {
      label: copy.unsubscribe,
      url: site + '/reminders.html?lang=' + locale + '#' + payload.token,
    },
  };
}
