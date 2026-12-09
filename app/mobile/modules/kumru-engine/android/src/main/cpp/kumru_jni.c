// JNI köprüsü: Kotlin (KumruEngineModule.kt, Native nesnesi) -> Rust motorunun C arayüzü (kumru.h).
#include <jni.h>
#include <stdlib.h>
#include "kumru.h"

JNIEXPORT jint JNICALL
Java_expo_modules_kumruengine_Native_start(JNIEnv *env, jobject self, jstring data_dir, jstring web_dir, jboolean demo) {
  (void)self;
  if (demo) setenv("KUMRU_DEMO", "1", 1); else unsetenv("KUMRU_DEMO");
  const char *data = (*env)->GetStringUTFChars(env, data_dir, NULL);
  const char *web = (*env)->GetStringUTFChars(env, web_dir, NULL);
  jint port = (data && web) ? kumru_start(data, web) : -1;
  if (data) (*env)->ReleaseStringUTFChars(env, data_dir, data);
  if (web) (*env)->ReleaseStringUTFChars(env, web_dir, web);
  return port;
}

JNIEXPORT jstring JNICALL
Java_expo_modules_kumruengine_Native_launchKey(JNIEnv *env, jobject self) {
  (void)self;
  char *key = kumru_launch_key();
  if (!key) return NULL;
  jstring out = (*env)->NewStringUTF(env, key);
  kumru_string_free(key);
  return out;
}

JNIEXPORT void JNICALL
Java_expo_modules_kumruengine_Native_stop(JNIEnv *env, jobject self) {
  (void)env; (void)self;
  kumru_stop();
}
