// Kumru motorunun C arayüzü. Swift kabuğu yalnız bu dört işlevi bilir.
// Yer tutucu motor da gerçek motor (kumru-core) da aynı imzaları dışa aktarır.
#ifndef KUMRU_H
#define KUMRU_H

#include <stdint.h>

// Motoru 127.0.0.1'de başlatır ve dinlediği portu döner (> 0).
// data_dir: yazılabilir veri klasörü. web_dir: arayüz dosyalarının (index.html ...) klasörü. İkisi de UTF-8, NUL sonlu.
// Motor çalışıyorsa yeniden başlatmaz, aynı portu döner. Önceki portu veri klasöründe saklar ve boşsa yine onu
// kullanır (aynı port = aynı köken: arayüzün yerel depolaması korunur).
// Hata: -1 geçersiz bağımsız değişken, -2 başlatılamadı (ayrıntı stderr'de).
int32_t kumru_start(const char *data_dir, const char *web_dir);

// Yeni, tek kullanımlık (5 dakika geçerli) bir açılış anahtarı üretir: http://127.0.0.1:<port>/#key=<anahtar>
// Dönen dizgi kumru_string_free ile bırakılır. Motor çalışmıyorsa NULL.
char *kumru_launch_key(void);

// kumru_launch_key'in döndürdüğü dizgiyi bırakır. NULL verilebilir.
void kumru_string_free(char *s);

// Motoru durdurur ve portu bırakır. Çalışmıyorsa bir şey yapmaz.
void kumru_stop(void);

#endif
