// YALNIZ GELİŞTİRME: @react-native-clipboard/clipboard yerine tarayıcı panosu.
export default { setString: (s: string) => { navigator.clipboard?.writeText(s).catch(() => {}); } };
