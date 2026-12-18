# libkumru_engine.so = JNI köprüsü + Rust motorunun statik kitaplığı. rust/<abi>/ içeriğini scripts/motor.sh üretir.
cmake_minimum_required(VERSION 3.22)
project(kumru_engine C)

set(RUST_DIR ${CMAKE_CURRENT_SOURCE_DIR}/rust/${ANDROID_ABI})
if(NOT EXISTS ${RUST_DIR}/libkumru_ffi.a)
  message(FATAL_ERROR "${RUST_DIR}/libkumru_ffi.a yok: önce scripts/motor.sh android çalıştırın")
endif()

add_library(kumru_ffi STATIC IMPORTED)
set_target_properties(kumru_ffi PROPERTIES IMPORTED_LOCATION ${RUST_DIR}/libkumru_ffi.a)

add_library(kumru_engine SHARED src/main/cpp/kumru_jni.c)
target_include_directories(kumru_engine PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/rust)

# Rust'ın bağlanırken istediği sistem kitaplıkları (rustc native-static-libs notu; tahmin edilmez).
file(READ ${RUST_DIR}/rust-libs.txt RUST_LIBS)
separate_arguments(RUST_LIBS UNIX_COMMAND "${RUST_LIBS}")
target_link_libraries(kumru_engine kumru_ffi ${RUST_LIBS})
# Android 15+ 16 KB sayfa boyutlu cihazlar.
target_link_options(kumru_engine PRIVATE "-Wl,-z,max-page-size=16384")
