const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(root, 'backend', 'public', 'index.html'), 'utf8');
const webApp = fs.readFileSync(path.join(root, 'backend', 'public', 'app.js'), 'utf8');
const paywall = fs.readFileSync(path.join(root, 'src', 'screens', 'PaywallScreen.js'), 'utf8');
const profile = fs.readFileSync(path.join(root, 'src', 'screens', 'ProfileScreen.js'), 'utf8');
const appConfig = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
const easConfig = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8'));
const mobilePackage = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const mobilePackageLock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const nationalCard = fs.readFileSync(path.join(root, 'src', 'components', 'NationalGameCard.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'backend', 'public', 'styles.css'), 'utf8');
const serviceWorker = fs.readFileSync(path.join(root, 'backend', 'public', 'sw.js'), 'utf8');
const appRoot = fs.readFileSync(path.join(root, 'App.js'), 'utf8');
const disclaimer = fs.readFileSync(path.join(root, 'src', 'components', 'Disclaimer.js'), 'utf8');
const lockCard = fs.readFileSync(path.join(root, 'src', 'components', 'LockCard.js'), 'utf8');
const insightsCard = fs.readFileSync(path.join(root, 'src', 'components', 'RaceInsightsCard.js'), 'utf8');
const androidColors = fs.readFileSync(path.join(root, 'src', 'theme', 'colors.js'), 'utf8');
const ageGate = fs.readFileSync(path.join(root, 'src', 'screens', 'AgeGateScreen.js'), 'utf8');
const login = fs.readFileSync(path.join(root, 'src', 'screens', 'LoginScreen.js'), 'utf8');
const onboarding = fs.readFileSync(path.join(root, 'src', 'screens', 'OnboardingScreen.js'), 'utf8');
const history = fs.readFileSync(path.join(root, 'src', 'screens', 'HistoryScreen.js'), 'utf8');
const ecdTicketOutcomeCard = fs.readFileSync(path.join(root, 'src', 'components', 'EcdTicketOutcomeCard.js'), 'utf8');
const quinte = fs.readFileSync(path.join(root, 'src', 'screens', 'QuintePlusScreen.js'), 'utf8');
const trialBanner = fs.readFileSync(path.join(root, 'src', 'components', 'TrialBanner.js'), 'utf8');

const navigator = fs.readFileSync(path.join(root, 'src', 'navigation', 'RootNavigator.js'), 'utf8');
const historyScreen = fs.readFileSync(path.join(root, 'src', 'screens', 'HistoryScreen.js'), 'utf8');
const historyPrediction = fs.readFileSync(path.join(root, 'shared', 'historyPrediction.js'), 'utf8');
test('le site expose une section publique pour les arrivées officielles', () => {
  assert.match(html, /id="resultats"/);
  assert.match(html, /id="results-grid"/);
  assert.match(webApp, /races\/history\?country/);
  assert.match(webApp, /officialResultMarkup\(detail\)/);
});

test('le site affiche les références réunion/course et les gains Burkina', () => {
  assert.match(webApp, /function raceReference/);
  assert.match(webApp, /`R\$\{Number\(exact\[1\]\)\}C\$\{Number\(exact\[2\]\)\}`/);
  assert.match(webApp, /GAINS ECD · \$\{escapeHtml\(countryDetails/);
  assert.match(webApp, /Pronostic ParisPromax/);
  assert.match(webApp, /Rapports officiels en attente/);
  assert.match(styles, /\.ecd-gains-table/);
  assert.match(webApp, /BILAN DES TICKETS PARISPROMAX/);
  assert.match(webApp, /Sélections correctes du pronostic/);
  assert.match(webApp, /Solde théorique/);
  assert.match(styles, /\.ecd-ticket-outcome/);
  assert.match(ecdTicketOutcomeCard, /outcome\.winningTickets/);
  assert.match(history, /EcdTicketOutcomeCard/);
});

test('le site publie le bilan de gain du Grand Carnet après la course', () => {
  assert.match(webApp, /BILAN GRAND CARNET PARISPROMAX/);
  assert.match(webApp, /gainStatus === 'confirmed'/);
  assert.match(webApp, /Pronostic gagnant · gain officiel en attente/);
  assert.match(webApp, /Sélection correcte · montant officiel non calculable/);
  assert.match(webApp, /Calcul suspendu · rapport officiel incomplet/);
  assert.match(webApp, /Pronostic non gagnant · gain 0 FCFA/);
  assert.match(webApp, /Combinaisons gagnantes/);
  assert.match(webApp, /Solde théorique/);
  assert.match(styles, /\.grand-carnet-outcome/);
});

test('Android charge les tarifs officiels et affiche le montant réellement facturé', () => {
  assert.match(paywall, /api\s*\.\s*plans\(\)/);
  assert.match(paywall, /setPlans\(officialPlans\)/);
  assert.match(paywall, /fmtXOF\(referralPrice\(plan\)\)/);
});

test('le paiement explique comment obtenir le code OTP pour chaque operateur', () => {
  assert.match(html, /id="payment-guide"/);
  assert.match(webApp, /function yengaPaymentGuide/);
  assert.match(webApp, /\*144\*4\*6\*\$\{total\}#/);
  assert.match(webApp, /Comment payer avec \$\{operatorName\}/);
  assert.match(webApp, /Recevoir le code OTP/);
  assert.match(webApp, /saisissez uniquement cet OTP dans ParisPromax/);
  assert.match(styles, /\.payment-guide/);
  assert.match(paywall, /\*144\*4\*6\*\$\{amount\}#/);
});

test('l’accueil affiche les courses avant les abonnements et les raccourcis sans ticker', () => {
  const heroPosition = html.indexOf('id="accueil"');
  const plansPosition = html.indexOf('id="abonnements"');
  const coursesPosition = html.indexOf('id="courses-du-jour"');

  assert.ok(heroPosition > -1);
  assert.ok(coursesPosition > heroPosition);
  assert.ok(plansPosition > coursesPosition);
  const shortcuts = html.match(/<nav class="race-shortcuts"[^>]*>([\s\S]*?)<\/nav>/)?.[1] || '';
  for (const target of ['quinte-pays', 'ecd', 'publications', 'resultats']) {
    assert.ok(shortcuts.includes('href="#' + target + '"'));
    assert.ok(html.includes('id="' + target + '"'));
  }
  assert.match(html, /ABONNEMENTS[\s\S]*Choisissez votre formule/);
  assert.match(html, /COURSE &amp; PRONOSTIC/);
  assert.doesNotMatch(html, /plan-ticker/);
  assert.doesNotMatch(webApp, /plan-ticker-group|plan-ticker-track/);
});

test('la fenêtre de paiement reste lisible après le passage du site au thème clair', () => {
  const finalContrastLayer = styles.slice(styles.indexOf('contraste explicite et couche responsive finale'));
  assert.match(finalContrastLayer, /\.modal \{[\s\S]*--text: #14212b;[\s\S]*background: #ffffff;/);
  assert.match(finalContrastLayer, /\.form-stack input,[\s\S]*color: #14212b;[\s\S]*background: #f7f9fa;/);
  assert.match(finalContrastLayer, /\.operator-chip\.active \{[\s\S]*background: #eaf7f1;/);
  assert.match(html, /styles\.css\?v=20261231-1/);
  assert.match(html, /app\.js\?v=20261231-1/);
  assert.match(serviceWorker, /parispromax-shell-20261231-1/);
  assert.match(serviceWorker, /styles\.css\?v=20261231-1/);
  assert.match(serviceWorker, /app\.js\?v=20261231-1/);
});

test('les règles responsive finales couvrent tablette et téléphone', () => {
  const finalResponsiveLayer = styles.slice(styles.indexOf('contraste explicite et couche responsive finale'));
  assert.match(finalResponsiveLayer, /@media \(max-width: 980px\)[\s\S]*\.hero \{ grid-template-columns: 1fr;/);
  assert.match(finalResponsiveLayer, /@media \(max-width: 760px\)[\s\S]*\.results-grid,[\s\S]*grid-template-columns: 1fr;/);
  assert.match(finalResponsiveLayer, /@media \(max-width: 480px\)[\s\S]*\.hero h1 \{ font-size: clamp/);
});

test('Android utilise des surfaces claires et des textes visibles', () => {
  assert.match(appRoot, /<StatusBar style="dark" \/>/);
  assert.doesNotMatch(lockCard, /backgroundColor: 'rgba\(15,23,42,0\.92\)'/);
  assert.match(lockCard, /backgroundColor: 'rgba\(238,242,244,0\.96\)'/);
  assert.match(insightsCard, /card: \{[\s\S]*backgroundColor: COLORS\.surface/);
});

test('les surfaces vertes Android utilisent un texte blanc suffisamment contrasté', () => {
  assert.match(androidColors, /accent: '#087554',[\s\S]*onAccent: '#ffffff'/);
  assert.match(ageGate, /buttonText: \{ color: COLORS\.onAccent/);
  assert.match(login, /tabTextActive: \{ color: COLORS\.onAccent/);
  assert.match(login, /buttonText: \{ color: COLORS\.onAccent/);
  assert.match(onboarding, /nextText: \{ color: COLORS\.onAccent/);
  assert.match(paywall, /payText: \{ color: COLORS\.onAccent/);
  assert.match(history, /rateText: \{[\s\S]{0,160}color: COLORS\.onAccent/);
  assert.match(quinte, /comboNum: \{ color: COLORS\.onAccent/);
  assert.match(insightsCard, /selectionCountValue: \{ color: COLORS\.onAccent/);
  assert.match(trialBanner, /ctaText: \{ color: COLORS\.onAccent/);
});

test('le site et Android indiquent qu’aucun pari n’est effectué', () => {
  assert.match(html, /Aucun jeu ni pari n’est effectué sur ParisPromax/);
  assert.match(webApp, /Simulation uniquement : aucun jeu ni pari n’est effectué sur ParisPromax/);
  assert.match(disclaimer, /ParisPromax n’effectue et n’encaisse aucun jeu ni pari/);
  assert.match(nationalCard, /propositions et montants sont illustratifs/);
});

test('le jeu intelligent national est visible sur le web et Android', () => {
  assert.match(webApp, /renderNationalGameGuide\(game\)/);
  assert.match(webApp, /nationalStrategyMarkup\(detail\)/);
  assert.match(webApp, /nationalProposalMarkup\(game\)/);
  assert.match(webApp, /Couplé et Grand Carnet/);
  assert.match(nationalCard, /game\.strategies/);
  assert.match(nationalCard, /game\.proposal\.couples/);
  assert.match(nationalCard, /Toutes les combinaisons/);
  assert.match(nationalCard, /Grand carnet/);
});

test('le support WhatsApp officiel est disponible sur le web et Android', () => {
  assert.match(html, /wa\.me\/22668254941/);
  assert.match(profile, /wa\.me\/22668254941/);
  assert.doesNotMatch(profile, /\+226 68 25 49 41/);
});

test('la navigation web expose les quatre parcours prioritaires', () => {
  const desktopNavigation = html.match(/<nav class="desktop-nav"[\s\S]*?<\/nav>/)?.[0] || '';
  const mobileNavigation = html.match(/<nav class="mobile-nav[\s\S]*?<\/nav>/)?.[0] || '';

  [desktopNavigation, mobileNavigation].forEach((navigation) => {
    assert.match(navigation, /href="#courses-du-jour">Courses/);
    assert.match(navigation, /href="#publications">Pronostics/);
    assert.match(navigation, /href="#quinte-pays">Nationale/);
    assert.match(navigation, /href="#abonnements">Abonnements/);
    assert.doesNotMatch(navigation, /href="#resultats"|href="#contact"/);
  });
  assert.equal((desktopNavigation.match(/<a /g) || []).length, 4);

  // L’application conserve ses quatre onglets utiles, avec Compte à la place de Contact.
  assert.match(navigator, /name="Courses du jour"/);
  assert.match(navigator, /name="Résultats"/);
  assert.match(navigator, /name="Abonnements"/);
  assert.match(navigator, /name="Compte"/);
  assert.doesNotMatch(navigator, /name="Contact"/);
  assert.match(profile, />Mon compte</);
});

test('le site affiche une publication du jour attractive et partageable', () => {
  assert.match(html, /id="publications"/);
  assert.match(html, /data-copy-daily-publication/);
  assert.match(html, /data-share-daily-publication/);
  assert.match(webApp, /function renderDailyPublication/);
  assert.match(webApp, /buildDailyPublicationText/);
  assert.match(webApp, /dailyPublicationUrl/);
  assert.match(webApp, /copyDailyPublication/);
  assert.match(styles, /\.daily-publication-shell/);
  assert.match(styles, /\.daily-publication-card/);
});

test('les informations secondaires sont repliées et restent ouvrables par leur ancre', () => {
  assert.match(html, /<details class="performance-disclosure">[\s\S]*<summary>Voir la performance passée des pronostics<\/summary>[\s\S]*id="prediction-performance"/);
  assert.match(html, /<details class="community-disclosure">[\s\S]*<summary>[\s\S]*Besoin d’aide \?[\s\S]*<\/summary>[\s\S]*id="contact-referral-link"/);
  assert.doesNotMatch(html, /<details class="(?:performance|community)-disclosure" open/);
  assert.match(webApp, /function revealHashDisclosure\(\)/);
  assert.match(webApp, /window\.addEventListener\('hashchange', revealHashDisclosure\)/);
  assert.match(webApp, /revealHashDisclosure\(\);[\s\S]*startRaceCarousels\(\)/);
});

test('les résultats et le contact séparent les parcours utiles', () => {
  assert.match(historyScreen, /Course nationale/);
  assert.match(historyScreen, />ECD · Tickets & gains</);
  assert.match(html, /data-results-category="national"/);
  assert.match(html, /data-results-category="ecd"/);
  assert.match(html, /data-open-ecd-results/);
  assert.match(webApp, /resultCategory: 'ecd'/);
  assert.match(historyScreen, /useState\('ecd'\)/);
  assert.match(html, /href="https:\/\/t\.me\/ParisPromaxOfficiel"/);
  assert.match(html, /href="https:\/\/www\.facebook\.com\/parispromax"/);
  assert.match(html, /id="contact-referral-link"/);
  assert.match(profile, /t\.me\/ParisPromaxOfficiel/);
  assert.match(profile, /facebook\.com\/parispromax/);
  assert.match(profile, /Share\.share/);
  assert.match(webApp, /result\.isEcd \|\| result\.category === 'ecd'/);
  assert.match(historyPrediction, /function historyPredictionVariant/);
  assert.match(historyPrediction, /topPicks: item\.ecdTopPicks/);
  assert.match(historyPrediction, /groups: item\.ecdGroups \|\| item\.groups/);
  assert.match(historyScreen, /const displayItem = historyPredictionVariant\(item, category\)/);
});

test('le header ne duplique plus le bouton Android du bandeau rouge', () => {
  const headerStart = html.indexOf('<header class="site-header">');
  const headerEnd = html.indexOf('</header>', headerStart);
  const siteHeader = html.slice(headerStart, headerEnd);
  assert.notEqual(headerStart, -1);
  assert.notEqual(headerEnd, -1);
  assert.doesNotMatch(siteHeader, /header-android-download|href="\/download\/android"|Télécharger Android|Installer Android/);
  assert.doesNotMatch(styles, /\.header-android-download/);
  assert.match(styles, /@media \(max-width: 1180px\)[\s\S]*\.site-header \{ grid-template-columns: minmax\(0, 1fr\) auto;/);
});

test('un bandeau rouge anime rappelle la derniere version Android a chaque visite', () => {
  assert.equal((html.match(/data-android-download-banner/g) || []).length, 1);
  const bannerStart = html.indexOf('<a class="android-download-banner"');
  const bannerEnd = html.indexOf('</a>', bannerStart);
  assert.notEqual(bannerStart, -1);
  assert.notEqual(bannerEnd, -1);

  const openingTag = html.slice(bannerStart, html.indexOf('>', bannerStart) + 1);
  const banner = html.slice(bannerStart, bannerEnd);
  assert.doesNotMatch(openingTag, /\bhidden\b|aria-hidden="true"/);
  assert.match(banner, /href="\/download\/android"/);
  assert.match(banner, /Derni&egrave;re version Android/);
  assert.match(banner, /T&eacute;l&eacute;charger maintenant/);
  assert.match(styles, /\.android-download-banner \{[\s\S]{0,900}position: fixed;[\s\S]{0,900}background: #b42318;[\s\S]{0,900}animation: android-download-attention 1\.6s ease-in-out infinite;/);
  assert.match(styles, /@keyframes android-download-attention/);
  assert.match(styles, /body \{ padding-top: 44px; \}/);
  assert.match(styles, /\.site-header \{ top: 44px; \}/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*\.android-download-banner \{ background: #b42318; animation: none; \}/);
});

test('Android permet de partager le lien officiel de l’application', () => {
  assert.match(profile, /const ANDROID_DOWNLOAD_URL = 'https:\/\/www\.parispromax\.com\/download\/android'/);
  assert.match(profile, /const onShareAndroidApp = useCallback/);

  const blockStart = profile.indexOf("{Platform.OS === 'android' && (");
  const blockEnd = profile.indexOf('<View style={styles.referralCard}>', blockStart);
  assert.notEqual(blockStart, -1);
  assert.notEqual(blockEnd, -1);

  const appShareBlock = profile.slice(blockStart, blockEnd);
  assert.equal((profile.match(/<View style=\{styles\.androidAppCard\}>/g) || []).length, 1);
  assert.match(appShareBlock, /<View style=\{styles\.androidAppCard\}>/);
  assert.match(appShareBlock, />ParisPromax Android</);
  assert.match(appShareBlock, /Envoyez le lien officiel de téléchargement à vos proches/);
  assert.match(appShareBlock, /onPress=\{onShareAndroidApp\}/);
  assert.match(appShareBlock, /accessibilityRole="button"/);
  assert.match(appShareBlock, /accessibilityLabel="Partager ParisPromax pour Android"/);
  assert.match(appShareBlock, /accessibilityHint="Ouvre la feuille de partage avec le lien officiel de téléchargement"/);
  assert.match(appShareBlock, /accessibilityState=\{\{ disabled: sharingAndroidApp, busy: sharingAndroidApp \}\}/);
  assert.match(appShareBlock, /disabled=\{sharingAndroidApp\}/);
  assert.match(appShareBlock, /'Ouverture du partage…' : 'Partager ParisPromax'/);
  assert.match(profile, /if \(sharingAndroidApp\) return;[\s\S]*setSharingAndroidApp\(true\);[\s\S]*finally \{[\s\S]*setSharingAndroidApp\(false\)/);
  assert.match(profile, /androidShareButton: \{[\s\S]{0,120}minHeight: 48/);
  assert.doesNotMatch(appShareBlock, /github\.com\/GADIAGA-prog\/parispromax\/releases/);
  assert.match(profile, /Share\.share\([\s\S]{0,400}ANDROID_DOWNLOAD_URL[\s\S]{0,200}dialogTitle: 'Partager ParisPromax'/);
});

test('Android affiche la version native installée et le build EAS', () => {
  assert.match(profile, /from 'expo-application'/);
  assert.match(profile, /Application\.nativeApplicationVersion/);
  assert.match(profile, /Application\.nativeBuildVersion/);
  assert.match(profile, /Constants\.executionEnvironment === 'storeClient'/);
  assert.match(profile, />ParisPromax Android</);
  assert.match(profile, /v\{appVersion\}/);
  assert.match(profile, /build \$\{androidBuildVersion\}/);
  assert.match(profile, /accessibilityRole="link"/);
  assert.match(profile, /accessibilityLabel="Télécharger la dernière version Android"/);
  assert.match(profile, />Télécharger la dernière version</);
  assert.match(profile, /const onDownloadLatestAndroid = useCallback/);
  assert.match(profile, /Linking\.openURL\(ANDROID_DOWNLOAD_URL\)/);
  assert.match(profile, /onPress=\{onDownloadLatestAndroid\}/);
  assert.equal(appConfig.expo.version, '1.3.0');
  assert.equal(mobilePackage.version, appConfig.expo.version);
  assert.equal(mobilePackageLock.version, appConfig.expo.version);
  assert.equal(mobilePackageLock.packages[''].version, appConfig.expo.version);
  assert.equal(mobilePackage.dependencies['expo-application'], '~56.0.3');
  assert.equal(easConfig.cli.appVersionSource, 'remote');
  assert.equal(easConfig.build['production-apk'].autoIncrement, true);
  assert.equal(Object.hasOwn(appConfig.expo.android, 'versionCode'), false);
});

test('les actions de l’en-tête restent compactes et sur une seule ligne', () => {
  assert.match(styles, /-webkit-text-size-adjust: 100%/);
  assert.match(styles, /\.header-actions \.button \{[\s\S]*min-height: 34px;[\s\S]*font-size: 11px;[\s\S]*white-space: nowrap;/);
});

test('tout le programme ECD reste consultable sur téléphone et tablette', () => {
  assert.match(webApp, /faites défiler pour toutes les voir/);
  assert.match(webApp, /window\.matchMedia\('\(max-width: 980px\)'\)/);
  assert.match(styles, /@media \(max-width: 980px\)[\s\S]*\.race-list \{[\s\S]*overflow-y: auto;/);
  assert.match(styles, /\.track-label \{[\s\S]*writing-mode: horizontal-tb;/);
});
