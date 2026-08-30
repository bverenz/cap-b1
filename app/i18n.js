// app/i18n.js — Cap B1 shell i18n.
// French-first UI strings with an English toggle. Every UI-facing string in
// the app should be looked up through t(key) — never hardcoded in HTML/JS.
// Exercise CONTENT (curriculum JSON) is a separate concern from this module.

const STORAGE_KEY = 'capb1.lang';

export const STRINGS = {
  'app.name': { fr: 'Cap B1', en: 'Cap B1' },

  'nav.ariaMain': { fr: 'Navigation principale', en: 'Main navigation' },
  'nav.home': { fr: 'Accueil', en: 'Home' },
  'nav.session': { fr: 'Séance', en: 'Session' },
  'nav.map': { fr: 'Carte', en: 'Map' },
  'nav.journal': { fr: 'Journal', en: 'Journal' },
  'nav.settings': { fr: 'Réglages', en: 'Settings' },
  'nav.skipToContent': { fr: 'Aller au contenu', en: 'Skip to content' },

  'home.start': { fr: 'Commence ta séance', en: 'Start your session' },
  'home.due': { fr: 'À réviser aujourd’hui', en: 'Due for review today' },
  'home.regularity': { fr: 'Régularité', en: 'Regularity' },
  'home.retention': { fr: 'Rétention différée', en: 'Delayed retention' },

  'session.continue': { fr: 'Continuer', en: 'Continue' },
  'session.check': { fr: 'Vérifier', en: 'Check' },
  'session.skip': { fr: 'Passer', en: 'Skip' },
  'session.end': { fr: 'Terminer la séance', en: 'End session' },

  'feedback.why': { fr: 'Pourquoi ?', en: 'Why?' },
  'feedback.moreExamples': { fr: 'Encore des exemples', en: 'More examples' },
  'feedback.retype': { fr: 'Réécris la forme correcte', en: 'Retype the correct form' },
  'feedback.alsoNoticed': { fr: 'Aussi remarqué', en: 'Also noticed' },
  'feedback.accentWarn': { fr: 'Correct — attention à l’accent', en: 'Correct — watch the accent' },

  'exam.start': { fr: 'Commencer l’examen', en: 'Start exam' },
  'exam.submit': { fr: 'Soumettre', en: 'Submit' },
  'exam.timeLeft': { fr: 'Temps restant', en: 'Time left' },
  'exam.results': { fr: 'Résultats', en: 'Results' },

  'module.lesson': { fr: 'Leçon', en: 'Lesson' },
  'module.exam': { fr: 'Examen', en: 'Exam' },
  'module.production': { fr: 'Production', en: 'Production' },

  'settings.language': { fr: 'Langue', en: 'Language' },
  'settings.frOnly': { fr: 'Français uniquement', en: 'French only' },
  'settings.dailyTarget': { fr: 'Objectif quotidien', en: 'Daily target' },
  'settings.linkFile': { fr: 'Lier le fichier de progression', en: 'Link progress file' },
  'settings.export': { fr: 'Exporter', en: 'Export' },
  'settings.import': { fr: 'Importer', en: 'Import' },

  'common.next': { fr: 'Suivant', en: 'Next' },
  'common.back': { fr: 'Retour', en: 'Back' },
  'common.close': { fr: 'Fermer', en: 'Close' },
  'common.correct': { fr: 'Correct', en: 'Correct' },
  'common.incorrect': { fr: 'Incorrect', en: 'Incorrect' },
  'common.loading': { fr: 'Chargement…', en: 'Loading…' },

  'onboarding.harder': {
    fr: 'Réviser espacé et mélangé semble plus difficile — c’est le mécanisme qui fonctionne.',
    en: 'Spaced, mixed review feels harder — that difficulty is the mechanism working.',
  },

  'header.langToggleLabel': { fr: 'Changer de langue', en: 'Switch language' },

  'engine.placeholder': { fr: 'Cap B1 — moteur en construction', en: 'Cap B1 — engine under construction' },

  // ——— merged verbatim from app/items.js NEEDED_I18N (task A7) ———
  'item.answerLabel': { fr: 'Ta réponse', en: 'Your answer' },
  'item.dictationLabel': { fr: 'Écris ce que tu entends', en: 'Write what you hear' },
  'item.keyword': { fr: 'Mot imposé', en: 'Required word' },
  'item.accentHelper': { fr: 'Caractères accentués', en: 'Accented characters' },
  'item.matchHint': {
    fr: 'Clique à gauche, puis à droite pour associer. Reclique une étiquette pour défaire.',
    en: 'Click on the left, then on the right to pair. Click a chip again to undo.',
  },
  'item.matchLeft': { fr: 'Colonne A', en: 'Column A' },
  'item.matchRight': { fr: 'Colonne B', en: 'Column B' },
  'item.pairN': { fr: 'paire', en: 'pair' },
  'item.reorderHint': {
    fr: 'Clique deux étiquettes pour les échanger.',
    en: 'Click two chips to swap them.',
  },
  'item.errorHint': {
    fr: 'Clique sur le mot fautif, puis écris la forme correcte.',
    en: 'Click the faulty word, then type the correct form.',
  },
  'item.fixLabel': { fr: 'Forme correcte', en: 'Correct form' },
  'item.play': { fr: 'Écouter', en: 'Play' },
  'item.pause': { fr: 'Pause', en: 'Pause' },
  'item.replays': { fr: 'écoutes', en: 'plays' },
  'item.speed': { fr: 'Vitesse', en: 'Speed' },
  'item.speedNormal': { fr: 'normal', en: 'normal' },
  'item.speedSlow': { fr: 'lent', en: 'slow' },
  'item.audioMissing': { fr: 'audio indisponible', en: 'audio unavailable' },

  // ——— merged verbatim from app/feedback.js NEEDED_I18N (task A7) ———
  'feedback.yourAnswer': { fr: 'Ta réponse', en: 'Your answer' },
  'feedback.correctAnswer': { fr: 'Réponse correcte', en: 'Correct answer' },
  'feedback.noAnswer': { fr: '(pas de réponse)', en: '(no answer)' },
  'feedback.corrected': { fr: 'corrigé', en: 'corrected' },
  'feedback.notYet': { fr: 'pas encore…', en: 'not yet…' },
  'feedback.perfect': { fr: 'Parfait !', en: 'Perfect!' },
  'feedback.microCheck': { fr: 'Quelle règle s’applique ?', en: 'Which rule applies?' },
  'feedback.tryAgain': { fr: 'Pas celle-là — réessaie.', en: 'Not that one — try again.' },
  'feedback.timelineImp': {
    fr: 'imparfait — état ou décor qui dure',
    en: 'imparfait — ongoing state or background',
  },
  'feedback.timelinePc': {
    fr: 'passé composé — événement achevé, un point sur la ligne',
    en: 'passé composé — completed event, one point on the line',
  },
  'feedback.endings': { fr: 'Familles de terminaisons', en: 'Ending families' },
  'feedback.collocations': { fr: 'Constructions à retenir', en: 'Constructions to remember' },
  'feedback.whyOption': { fr: 'Ton choix', en: 'Your choice' },

  // ——— engine (A7) ———
  // Placeholders written as {name} are filled by engine.js's tf() helper.
  'common.save': { fr: 'Enregistrer', en: 'Save' },
  'common.cancel': { fr: 'Annuler', en: 'Cancel' },
  'common.open': { fr: 'Ouvrir', en: 'Open' },
  'common.all': { fr: 'Tout', en: 'All' },
  'common.retry': { fr: 'Réessayer', en: 'Retry' },
  'common.yes': { fr: 'Oui', en: 'Yes' },
  'common.no': { fr: 'Non', en: 'No' },

  'error.contentTitle': { fr: 'Contenu indisponible', en: 'Content unavailable' },
  'error.contentBody': {
    fr: 'Le fichier {file} n’a pas pu être chargé. Ce contenu n’est pas encore disponible.',
    en: 'The file {file} could not be loaded. This content is not available yet.',
  },
  'error.unknownModule': { fr: 'Module inconnu.', en: 'Unknown module.' },

  // Boot recovery — shown when the saved progress cannot be read (wrong
  // shape, wrong version, hand-edited file, a crash during startup). Never
  // let a bad save leave the learner on a silent "Chargement…".
  'recovery.title': {
    fr: 'Ta sauvegarde n’a pas pu être lue',
    en: 'Your saved progress could not be read',
  },
  'recovery.body': {
    fr: 'Le fichier de progression enregistré n’a pas la forme attendue, donc l’application ne peut pas démarrer. Rien n’a été effacé : exporte d’abord une copie de sécurité, puis repars de zéro si nécessaire.',
    en: 'The saved progress file does not have the expected shape, so the app cannot start. Nothing has been deleted: export a backup copy first, then start over if you need to.',
  },
  'recovery.detail': {
    fr: 'Détail technique : {detail}',
    en: 'Technical detail: {detail}',
  },
  'recovery.export': { fr: 'Exporter la sauvegarde', en: 'Export the saved data' },
  'recovery.exportHint': {
    fr: 'Télécharge le contenu enregistré tel quel. Garde ce fichier : il peut servir à récupérer ta progression.',
    en: 'Downloads the stored content exactly as it is. Keep this file — it can be used to recover your progress.',
  },
  'recovery.exportDone': { fr: 'Copie de sécurité téléchargée.', en: 'Backup downloaded.' },
  'recovery.exportEmpty': {
    fr: 'Rien à exporter : aucune sauvegarde n’a été trouvée.',
    en: 'Nothing to export: no saved data was found.',
  },
  'recovery.reset': { fr: 'Repartir de zéro', en: 'Start over' },
  'recovery.resetHint': {
    fr: 'Remplace la sauvegarde illisible par une progression vierge. Cette action est définitive.',
    en: 'Replaces the unreadable save with blank progress. This cannot be undone.',
  },
  'recovery.resetConfirm': {
    fr: 'Repartir de zéro effacera définitivement la sauvegarde actuelle. Exporte-la d’abord si tu veux la garder. Continuer ?',
    en: 'Starting over permanently erases the current save. Export it first if you want to keep it. Continue?',
  },
  'recovery.resetFailed': {
    fr: 'La remise à zéro a échoué. Réessaie ou recharge la page.',
    en: 'The reset failed. Try again or reload the page.',
  },

  'error.noContent': {
    fr: 'Aucun module n’est encore disponible. Reviens quand le contenu sera prêt.',
    en: 'No module is available yet. Come back once the content is ready.',
  },

  'dev.banner': {
    fr: 'Mode démo — contenu de test (b11-m99), progression réelle.',
    en: 'Demo mode — fixture content (b11-m99), real progress.',
  },

  'home.startSession': { fr: 'Commencer la séance', en: 'Start the session' },
  'home.regularityWindow': { fr: 'Les 14 derniers jours', en: 'Last 14 days' },
  'home.dayDone': { fr: 'séance faite', en: 'session done' },
  'home.dayEmpty': { fr: 'pas de séance', en: 'no session' },
  'home.retentionHelp': {
    fr: 'Tes réponses justes sur des exercices revus après au moins 24 h. C’est la mesure qui compte vraiment.',
    en: 'Your correct answers on items revisited after at least 24 hours. This is the measure that really counts.',
  },
  'home.secondary': { fr: 'secondaire', en: 'secondary' },
  'home.sameDay': { fr: 'Réussite le jour même', en: 'Same-day accuracy' },
  'home.noData': { fr: 'pas encore de données', en: 'no data yet' },
  'home.noDataHelp': {
    fr: 'Il faut au moins 20 réponses différées pour que ce chiffre veuille dire quelque chose.',
    en: 'At least 20 delayed answers are needed before this figure means anything.',
  },
  'home.modules': { fr: 'Modules', en: 'Modules' },
  'home.placementCta': {
    fr: 'Commence par le test de placement : il situe ton niveau avant les modules.',
    en: 'Start with the placement test: it sets your level before the modules.',
  },

  'map.title': { fr: 'Carte de maîtrise', en: 'Mastery map' },
  'map.intro': {
    fr: 'Une case par point de grammaire. La couleur suit tes réponses, pas ton ressenti.',
    en: 'One cell per grammar point. The colour follows your answers, not your feelings.',
  },
  'map.fewData': { fr: 'encore peu de données ({n}/{min})', en: 'still little data ({n}/{min})' },
  'map.evidence': { fr: '{n} réponse(s)', en: '{n} answer(s)' },
  'map.history': { fr: 'Historique', en: 'History' },
  'map.reviewPoint': { fr: 'Réviser ce point', en: 'Review this point' },
  'map.decay': {
    fr: '−{p} % : {d} jour(s) sans révision',
    en: '−{p}%: {d} day(s) without review',
  },
  'map.awaitingGap': {
    fr: 'Solide, mais pas encore revu après une nuit — la couleur passera au vert après une révision différée.',
    en: 'Solid, but not yet revisited after a night — the colour turns green after one delayed review.',
  },
  'map.noHistory': { fr: 'Aucune réponse enregistrée sur ce point.', en: 'No answer recorded on this point yet.' },
  'map.cause.new': { fr: 'découverte', en: 'first pass' },
  'map.cause.practice': { fr: 'pratique', en: 'practice' },
  'map.cause.review': { fr: 'révision', en: 'review' },
  'map.cause.exam': { fr: 'examen', en: 'exam' },
  'map.cause.decay': { fr: 'oubli', en: 'decay' },
  'map.cause.placement': { fr: 'placement', en: 'placement' },

  'placement.title': { fr: 'Diagnostic de placement', en: 'Placement diagnostic' },
  'placement.intro': {
    fr: 'Avant de commencer, on mesure où tu en es. Ce test ne t’apprend rien : il sert à régler le parcours sur ton niveau réel.',
    en: 'Before starting, we measure where you are. This test teaches nothing: it tunes the course to your real level.',
  },
  'placement.noFeedback': {
    fr: 'Pas de correction pendant le test — tu auras l’explication de chaque question à la fin. Si une partie est trop difficile, le test s’arrête là : c’est prévu, et ce n’est pas un échec.',
    en: 'No feedback during the test — you get the explanation for every question at the end. If a section is too hard the test stops there: that is by design, and it is not a failure.',
  },
  'placement.start': { fr: 'Commencer le diagnostic', en: 'Start the diagnostic' },
  'placement.doneTitle': { fr: 'Diagnostic terminé', en: 'Diagnostic finished' },
  'placement.doneBody': {
    fr: 'Voilà ton point de départ. Les modules sont maintenant réglés sur ce niveau.',
    en: 'This is your starting point. The modules are now tuned to that level.',
  },
  'placement.notReached': { fr: 'non atteinte', en: 'not reached' },
  'placement.seeded': { fr: 'Niveau de départ par point', en: 'Starting level per point' },
  'placement.startLearning': { fr: 'Commencer à apprendre', en: 'Start learning' },

  // End-of-test correction (2026-08-30). The diagnostic still teaches nothing
  // WHILE it measures — showing the rule mid-test would contaminate the very
  // next answer — but every question is explained once the run is over.
  'placement.reviewTitle': { fr: 'Correction détaillée', en: 'Detailed review' },
  'placement.reviewIntro': {
    fr: 'Chaque question, ta réponse, et pourquoi elle est juste ou fausse. Les questions ratées sont ouvertes ; clique sur une question juste pour voir l’explication.',
    en: 'Every question, your answer, and why it is right or wrong. The ones you missed are open; tap a correct one to see its explanation.',
  },
  'placement.reviewRight': { fr: 'Juste', en: 'Right' },
  'placement.reviewWrong': { fr: 'Faux', en: 'Wrong' },
  'placement.reviewYour': { fr: 'Ta réponse', en: 'Your answer' },
  'placement.reviewCorrect': { fr: 'Bonne réponse', en: 'Correct answer' },
  'placement.reviewWhy': { fr: 'Pourquoi', en: 'Why' },
  'placement.reviewWhyYours': {
    fr: 'Pourquoi ta réponse ne marche pas ici',
    en: 'Why your answer does not work here',
  },
  'placement.reviewSkipped': { fr: 'Section non atteinte', en: 'Section not reached' },
  'placement.reviewScore': { fr: '{ok} sur {total} — {pct}', en: '{ok} of {total} — {pct}' },

  'module.statusLocked': { fr: 'verrouillé', en: 'locked' },
  'module.statusActive': { fr: 'actif', en: 'active' },
  'module.statusExamReady': { fr: 'examen disponible', en: 'exam available' },
  'module.statusPassed': { fr: 'réussi', en: 'passed' },
  'module.lessonProgress': { fr: 'Leçon {done}/{total}', en: 'Lesson {done}/{total}' },
  'module.lessonDone': { fr: 'leçon terminée', en: 'lesson finished' },
  'module.lessonOngoing': { fr: 'leçon en cours', en: 'lesson in progress' },
  'module.attempts': { fr: 'Tentatives d’examen', en: 'Exam attempts' },
  'module.noAttempt': { fr: 'aucune tentative', en: 'no attempt' },
  'module.bestScore': { fr: 'meilleur score {p} %', en: 'best score {p}%' },
  'module.productionYes': { fr: 'Production écrite rendue', en: 'Written production submitted' },
  'module.productionNo': { fr: 'Production écrite à faire', en: 'Written production to do' },
  'module.canDo': { fr: 'Ce que tu sauras faire', en: 'What you will be able to do' },
  'module.lessonList': { fr: 'La leçon', en: 'The lesson' },
  'module.entryDone': { fr: 'fait', en: 'done' },
  'module.entryTodo': { fr: 'à faire', en: 'to do' },
  'module.reopenRule': { fr: 'Revoir la règle', en: 'Review the rule' },
  'module.itemCount': { fr: '{n} exercice(s)', en: '{n} exercise(s)' },

  'lesson.rule': { fr: 'Règle', en: 'Rule' },
  'lesson.pretest': { fr: 'Pré-test', en: 'Pretest' },
  'lesson.practice': { fr: 'Pratique', en: 'Practice' },
  'lesson.examples': { fr: 'Exemples', en: 'Examples' },
  'lesson.gotIt': { fr: 'J’ai compris', en: 'Got it' },

  'gate.title': { fr: 'Critères pour passer l’examen', en: 'Criteria to take the exam' },
  'gate.items': { fr: '{done}/{need} exercices faits dans ce module', en: '{done}/{need} exercises done in this module' },
  'gate.types': { fr: '{done}/{need} types d’exercices différents', en: '{done}/{need} different exercise types' },
  'gate.production': { fr: 'Production écrite rendue', en: 'Written production submitted' },
  'gate.takeExam': { fr: 'Passer l’examen', en: 'Take the exam' },
  'gate.missing': { fr: 'Il te manque encore ceci :', en: 'You are still missing this:' },

  'prod.title': { fr: 'Production écrite', en: 'Written production' },
  'prod.words': { fr: '{n} mots — minimum {min}', en: '{n} words — minimum {min}' },
  'prod.textLabel': { fr: 'Ton texte', en: 'Your text' },
  'prod.rubric': { fr: 'Auto-évaluation', en: 'Self-assessment' },
  'prod.rubricLocked': {
    fr: 'Écris au moins {min} mots pour ouvrir l’auto-évaluation.',
    en: 'Write at least {min} words to unlock the self-assessment.',
  },
  'prod.saved': { fr: 'Texte enregistré.', en: 'Text saved.' },
  'prod.claudeNote': {
    fr: 'L’examinateur Claude peut corriger ce texte en détail — ouvre une session Claude et demande-lui.',
    en: 'The Claude examiner can correct this text in detail — open a Claude session and ask.',
  },

  'session.phaseWarmup': { fr: 'Échauffement', en: 'Warm-up' },
  'session.phaseReview': { fr: 'Révisions', en: 'Review' },
  'session.phaseNew': { fr: 'Nouveau', en: 'New' },
  'session.phaseMix': { fr: 'Mélange', en: 'Mix' },
  'session.step': { fr: '{n} sur {total}', en: '{n} of {total}' },
  'session.pretestBanner': {
    fr: 'Devine d’abord — c’est normal de se tromper.',
    en: 'Guess first — getting it wrong is normal.',
  },
  'session.reviewOnlyOffer': {
    fr: 'Beaucoup de révisions t’attendent aujourd’hui. Tu peux ne faire que les révisions.',
    en: 'A lot of review is waiting today. You can do the review only.',
  },
  'session.reviewOnlyAccept': { fr: 'Révisions seulement', en: 'Review only' },
  'session.reviewOnlyDismiss': { fr: 'Faire la séance complète', en: 'Do the full session' },
  'session.welcomeBack': { fr: 'Bon retour !', en: 'Welcome back!' },
  'session.welcomeBackBody': {
    fr: 'Tu as fait une pause. On redémarre en douceur : aujourd’hui, révisions seulement.',
    en: 'You took a break. Let’s restart gently: today, review only.',
  },
  'session.empty': {
    fr: 'Rien à réviser aujourd’hui. Reviens demain, ou avance dans un module.',
    en: 'Nothing to review today. Come back tomorrow, or move ahead in a module.',
  },
  'session.miniTitle': { fr: 'Révision ciblée — {point}', en: 'Targeted review — {point}' },
  'session.recapTitle': { fr: 'Séance terminée', en: 'Session finished' },
  'session.recapItems': { fr: 'Exercices faits', en: 'Exercises done' },
  'session.recapNew': { fr: 'Nouveaux', en: 'New' },
  'session.recapMistakes': { fr: 'À retravailler', en: 'To rework' },
  'session.recapClean': { fr: 'Aucune erreur cette fois.', en: 'No mistake this time.' },
  'session.tomorrow': { fr: 'À demain !', en: 'See you tomorrow!' },
  'session.backHome': { fr: 'Retour à l’accueil', en: 'Back to home' },
  'session.quit': { fr: 'Arrêter la séance', en: 'Stop the session' },

  'exam.moduleTitle': { fr: 'Examen — {module}', en: 'Exam — {module}' },
  'exam.checkpointTitle': { fr: 'Bilan de palier', en: 'Checkpoint' },
  'exam.checkpointLadder': { fr: 'Bilan de palier', en: 'Checkpoint' },
  'exam.checkpointIntro': {
    fr: 'L’examen qui ferme le palier : il reprend tous les modules d’un coup, en temps limité.',
    en: 'The exam that closes the tier: it covers every module at once, against the clock.',
  },
  'exam.checkpointGate': {
    fr: '{done}/{total} modules réussis',
    en: '{done}/{total} modules passed',
  },
  'exam.checkpointLocked': {
    fr: 'Le bilan s’ouvre quand tous les modules du palier sont réussis.',
    en: 'The checkpoint opens once every module in the tier is passed.',
  },
  'exam.checkpointStart': { fr: 'Passer le bilan de palier', en: 'Take the checkpoint' },
  'exam.checkpointFailLine': {
    fr: 'Pas encore. Reprends les points les plus faibles ci-dessous, puis passe l’autre variante.',
    en: 'Not yet. Go back over the weakest points below, then take the other variant.',
  },
  'exam.checkpointPassLine': {
    fr: 'Palier validé. Tu as bouclé B1.1 — le niveau suivant est à ta portée.',
    en: 'Tier cleared. You have finished B1.1 — the next level is within reach.',
  },
  'exam.reviewWeak': { fr: 'Revoir mes points faibles', en: 'Review my weak points' },
  'exam.checkpointVariantLocked': {
    fr: 'L’autre variante s’ouvre après une première tentative.',
    en: 'The other variant opens after a first attempt.',
  },
  'exam.otherVariant': { fr: 'Passer l’autre variante', en: 'Take the other variant' },
  'exam.variant': { fr: 'Variante {v}', en: 'Variant {v}' },
  'exam.question': { fr: 'Question {n} sur {total}', en: 'Question {n} of {total}' },
  'exam.prev': { fr: 'Précédente', en: 'Previous' },
  'exam.next': { fr: 'Suivante', en: 'Next' },
  'exam.savedAnswer': { fr: 'Réponse enregistrée', en: 'Saved answer' },
  'exam.noFeedbackNote': {
    fr: 'Pas de correction pendant l’examen. Tu peux revenir en arrière et modifier tes réponses jusqu’à l’envoi.',
    en: 'No feedback during the exam. You can go back and change your answers until you submit.',
  },
  'exam.unanswered': { fr: '{n} question(s) sans réponse', en: '{n} unanswered question(s)' },
  'exam.timeUp': {
    fr: 'Temps écoulé. Envoi automatique dans {n} s — termine ta phrase.',
    en: 'Time is up. Automatic submission in {n} s — finish your sentence.',
  },
  'exam.scoreLabel': { fr: 'Score', en: 'Score' },
  'exam.passMark': { fr: 'seuil {p} %', en: 'pass mark {p}%' },
  'exam.passed': { fr: 'Réussi', en: 'Passed' },
  'exam.failed': { fr: 'Pas encore', en: 'Not yet' },
  'exam.passLine': {
    fr: 'Module validé. Le suivant est ouvert — prends le temps qu’il te faut.',
    en: 'Module cleared. The next one is open — take the time you need.',
  },
  'exam.failLine': {
    fr: 'Pas encore — révisons, puis on repasse.',
    en: 'Not yet — let’s review, then take it again.',
  },
  'exam.breakdown': { fr: 'Détail par point', en: 'Per-point breakdown' },
  'exam.colPoint': { fr: 'Point', en: 'Point' },
  'exam.colScore': { fr: 'Réussite', en: 'Success' },
  'exam.mistakes': { fr: 'Tes erreurs, une par une', en: 'Your mistakes, one by one' },
  'exam.variantLocked': {
    fr: 'Cette variante s’ouvre après la révision ciblée.',
    en: 'This variant opens after the targeted review.',
  },
  'exam.gateLocked': {
    fr: 'Les critères de l’examen ne sont pas encore remplis.',
    en: 'The exam criteria are not met yet.',
  },
  'exam.noVariant': { fr: 'Ce module n’a pas encore d’examen.', en: 'This module has no exam yet.' },
  'exam.backModule': { fr: 'Retour au module', en: 'Back to the module' },

  'rem.title': { fr: 'Révision ciblée', en: 'Targeted review' },
  'rem.intro': {
    fr: 'On reprend les points manqués : les règles d’abord, les exercices ensuite.',
    en: 'Back over the missed points: rules first, exercises after.',
  },
  'rem.points': { fr: 'Points repris', en: 'Points revisited' },
  'rem.start': { fr: 'Commencer la révision ciblée', en: 'Start the targeted review' },
  'rem.done': {
    fr: 'Révision terminée. L’autre variante de l’examen est ouverte.',
    en: 'Review finished. The other exam variant is now open.',
  },
  'rem.openExam': { fr: 'Passer l’autre variante', en: 'Take the other variant' },
  'rem.pending': { fr: 'révision ciblée à faire', en: 'targeted review to do' },

  'journal.title': { fr: 'Journal des erreurs', en: 'Mistake log' },
  'journal.intro': {
    fr: 'Chaque erreur reste ici jusqu’à ce que tu la reprennes. C’est ta liste de travail, pas un bulletin.',
    en: 'Every mistake stays here until you rework it. It is your worklist, not a report card.',
  },
  'journal.empty': { fr: 'Aucune erreur enregistrée pour l’instant.', en: 'No mistake recorded yet.' },
  'journal.noMatch': { fr: 'Aucune erreur ne correspond à ce filtre.', en: 'No mistake matches this filter.' },
  'journal.topClasses': { fr: 'Tes trois types d’erreurs les plus fréquents', en: 'Your three most frequent error types' },
  'journal.filterClass': { fr: 'Type d’erreur', en: 'Error type' },
  'journal.filterPoint': { fr: 'Point de grammaire', en: 'Grammar point' },
  'journal.reworked': { fr: 'reprise {n} fois', en: 'reworked {n} times' },
  'journal.notReworked': { fr: 'pas encore reprise', en: 'not reworked yet' },
  'journal.countLabel': { fr: '{n} erreur(s)', en: '{n} mistake(s)' },
  'journal.unknownModule': { fr: 'module inconnu', en: 'unknown module' },
  // The mistake log used to show only "what you wrote -> what was expected".
  // The authored explanation for every item was sitting unused in the content
  // files; these label the block that finally surfaces it (2026-08-25).
  'journal.why': { fr: 'Pourquoi cette réponse', en: 'Why this answer' },
  'journal.yourAnswer': { fr: 'Ta réponse', en: 'Your answer' },
  'journal.whyYours': {
    fr: 'Pourquoi ta réponse ne marche pas ici',
    en: 'Why your answer does not work here',
  },
  'journal.noExplanation': {
    fr: 'Pas d’explication enregistrée pour cet exercice.',
    en: 'No explanation stored for this exercise.',
  },

  'settings.title': { fr: 'Réglages', en: 'Settings' },
  'settings.frOnlyHelp': {
    fr: 'Masque les explications en anglais, même quand l’interface est en anglais.',
    en: 'Hides the English explanations, even when the interface is in English.',
  },
  'settings.dailyTargetUnit': { fr: 'minutes par jour', en: 'minutes a day' },
  'settings.fileSection': { fr: 'Fichier de progression', en: 'Progress file' },
  'settings.fileLinked': { fr: 'lié — sauvegarde automatique', en: 'linked — saved automatically' },
  'settings.fileUnlinked': { fr: 'non lié — sauvegarde dans ce navigateur', en: 'not linked — saved in this browser' },
  'settings.fileUnsupported': {
    fr: 'non pris en charge par ce navigateur — sauvegarde dans ce navigateur',
    en: 'not supported by this browser — saved in this browser',
  },
  'settings.relink': { fr: 'Relier le fichier', en: 'Re-link the file' },
  'settings.fileUnsupportedNote': {
    fr: 'Sur cet appareil, ta progression est enregistrée directement dans le navigateur. Pense à Réglages → Exporter de temps en temps pour garder une copie.',
    en: 'On this device, your progress is saved directly in the browser. Remember to check Settings → Export from time to time to keep a copy.',
  },
  'settings.linkDone': { fr: 'Fichier lié.', en: 'File linked.' },
  'settings.linkFailed': { fr: 'Liaison annulée ou impossible.', en: 'Linking cancelled or unavailable.' },
  'settings.importDone': { fr: 'Progression importée.', en: 'Progress imported.' },
  'settings.importFailed': { fr: 'Importation impossible : fichier invalide.', en: 'Import failed: invalid file.' },
  'settings.about': { fr: 'À propos', en: 'About' },
  'settings.aboutLine1': {
    fr: 'Cap B1 — un parcours vers le DELF B1 bâti sur la répétition espacée, l’entraînement mélangé et la correction expliquée.',
    en: 'Cap B1 — a path to the DELF B1 built on spaced repetition, interleaved practice and explained corrections.',
  },
  'settings.aboutLine2': {
    fr: 'Tout reste sur ton ordinateur : ta progression n’est envoyée nulle part.',
    en: 'Everything stays on your computer: your progress is sent nowhere.',
  },

  'onboarding.step': { fr: 'Étape {n} sur {total}', en: 'Step {n} of {total}' },
  'onboarding.title1': { fr: 'Comment ça marche', en: 'How it works' },
  'onboarding.body1': {
    fr: 'Vingt-cinq minutes par jour : un échauffement sur tes erreurs de la veille, des révisions programmées, une nouvelle règle, puis un mélange. Rien de plus.',
    en: 'Twenty-five minutes a day: a warm-up on yesterday’s mistakes, scheduled review, one new rule, then a mix. Nothing more.',
  },
  'onboarding.title2': { fr: 'Lier ton fichier de progression', en: 'Link your progress file' },
  'onboarding.body2': {
    fr: 'Tu peux enregistrer ta progression dans un fichier sur ton ordinateur. Elle survit alors à un nettoyage du navigateur.',
    en: 'You can save your progress to a file on your computer. It then survives a browser clean-up.',
  },
  'onboarding.fileFallback': {
    fr: 'Sans fichier lié, ta progression reste enregistrée dans ce navigateur.',
    en: 'Without a linked file, your progress stays saved in this browser.',
  },
  'onboarding.title3': { fr: 'Le bouton EN', en: 'The EN button' },
  'onboarding.body3': {
    fr: 'L’interface est en français. Le bouton EN en haut affiche l’anglais en plus, jamais à la place : les consignes et les explications apparaissent alors dans les deux langues.',
    en: 'The interface is in French. The EN button at the top adds English, never replaces French: instructions and explanations then appear in both languages.',
  },
  'onboarding.later': { fr: 'Plus tard', en: 'Later' },
  'onboarding.finish': { fr: 'C’est parti', en: 'Let’s go' },
};

function readStoredLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'fr' || saved === 'en') return saved;
  } catch (err) {
    // localStorage unavailable (privacy mode, etc.) — fall through to default.
  }
  return 'fr';
}

let currentLang = readStoredLang();
const listeners = new Set();

export function t(key) {
  const entry = STRINGS[key];
  if (!entry) return key;
  return entry[currentLang] || entry.fr || entry.en || key;
}

export function setLang(lang) {
  if (lang !== 'fr' && lang !== 'en') return;
  currentLang = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch (err) {
    // Ignore write failures — in-memory lang state still updates.
  }
  listeners.forEach((cb) => cb(currentLang));
}

export function getLang() {
  return currentLang;
}

export function onChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
